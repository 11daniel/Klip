-- =============================================================================
-- Klip — Complete, Idempotent Supabase SQL Editor Migration Script
-- =============================================================================
-- Safe to paste and run directly in Supabase Dashboard -> SQL Editor (and safe
-- to re-run if you need to re-apply policies or backfill profiles).
--
-- Covers:
--   1. Extensions & Core Tables (11 tables)
--   2. Triggers, Search Vector Sync & Existing auth.users -> profiles Backfill
--   3. Helper Functions & RPCs (safe UUID checks, household invite join)
--   4. Row-Level Security (RLS) Policies for authenticated users
--   5. Private `receipts` Storage Bucket & Storage Object Policies
--   6. Default System Categories (12 categories, idempotent)
--   7. Optional pg_cron Scheduled Jobs (30-day receipt cleanup + recurring)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extensions
-- -----------------------------------------------------------------------------
create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 2. Tables, Constraints & Indexes
-- -----------------------------------------------------------------------------

-- 2.1 Profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  avatar_url text,
  default_currency text not null default 'PHP',
  theme_preference text not null default 'system' check (theme_preference in ('system', 'light', 'dark')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Auto-create profile when a new user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      split_part(new.email, '@', 1),
      'User'
    ),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Backfill profiles for any auth.users created BEFORE this script was run
-- (prevents FK failures on expenses.user_id / receipt_images.uploaded_by)
insert into public.profiles (id, display_name, avatar_url)
select
  u.id,
  coalesce(
    u.raw_user_meta_data ->> 'full_name',
    u.raw_user_meta_data ->> 'name',
    split_part(u.email, '@', 1),
    'User'
  ),
  u.raw_user_meta_data ->> 'avatar_url'
from auth.users u
on conflict (id) do nothing;

-- 2.2 Households & Household Members
create or replace function public.generate_invite_code()
returns text
language plpgsql
as $$
declare
  chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  result text := '';
  i int;
begin
  for i in 1..8 loop
    result := result || substr(chars, floor(random() * length(chars) + 1)::int, 1);
  end loop;
  return result;
end;
$$;

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) > 0),
  default_currency text not null default 'PHP',
  invite_code text not null unique default public.generate_invite_code(),
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.household_members (
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

-- Auto-add household creator as admin
create or replace function public.handle_new_household()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.household_members (household_id, user_id, role)
  values (new.id, new.created_by, 'admin')
  on conflict (household_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_household_created on public.households;
create trigger on_household_created
  after insert on public.households
  for each row execute procedure public.handle_new_household();

-- 2.3 Categories
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete cascade,
  household_id uuid references public.households (id) on delete cascade,
  name text not null,
  icon text not null default 'receipt',
  color text not null default '#10b981',
  is_system boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_categories_scope
  on public.categories (is_system, user_id, household_id);

-- 2.4 Recurring Rules
create table if not exists public.recurring_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  household_id uuid references public.households (id) on delete cascade,
  paid_by_user_id uuid not null references public.profiles (id) on delete restrict,
  merchant_name text not null,
  amount numeric(14, 2) not null check (amount >= 0),
  currency text not null default 'PHP',
  category_id uuid references public.categories (id) on delete set null,
  payment_method text,
  notes text,
  frequency text not null check (frequency in ('weekly', 'monthly', 'yearly')),
  next_run_date date not null,
  split_type text not null default 'none' check (split_type in ('none', 'equal', 'exact', 'percentage')),
  split_config jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_recurring_rules_due
  on public.recurring_rules (is_active, next_run_date);

-- 2.5 Expenses (manual & scanned; persists permanently after 30-day image deletion)
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  household_id uuid references public.households (id) on delete cascade,
  paid_by_user_id uuid not null references public.profiles (id) on delete restrict,
  merchant_name text not null,
  transaction_date date not null default current_date,
  original_currency text not null default 'PHP',
  original_subtotal numeric(14, 2) not null default 0,
  original_tax numeric(14, 2) not null default 0,
  original_tip numeric(14, 2) not null default 0,
  original_discount numeric(14, 2) not null default 0,
  original_total numeric(14, 2) not null check (original_total >= 0),
  exchange_rate numeric(18, 6) not null default 1.0 check (exchange_rate > 0),
  workspace_currency text not null default 'PHP',
  converted_total numeric(14, 2) not null check (converted_total >= 0),
  category_id uuid references public.categories (id) on delete set null,
  payment_method text,
  notes text,
  split_type text not null default 'none' check (split_type in ('none', 'equal', 'exact', 'percentage', 'itemized')),
  ai_confidence numeric(4, 3),
  math_mismatch boolean not null default false,
  recurring_rule_id uuid references public.recurring_rules (id) on delete set null,
  search_vector tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_expenses_personal
  on public.expenses (user_id, transaction_date desc)
  where household_id is null;
create index if not exists idx_expenses_household
  on public.expenses (household_id, transaction_date desc)
  where household_id is not null;
create index if not exists idx_expenses_category
  on public.expenses (category_id);
create index if not exists idx_expenses_search
  on public.expenses using gin (search_vector);

-- 2.6 Expense Line Items
create table if not exists public.expense_line_items (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses (id) on delete cascade,
  description text not null,
  quantity numeric(10, 3) not null default 1,
  unit_price numeric(14, 2) not null default 0,
  discount numeric(14, 2) not null default 0,
  line_total numeric(14, 2) not null default 0,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_line_items_expense
  on public.expense_line_items (expense_id, sort_order);

-- Keep expenses.search_vector synced with merchant_name, notes, and line items
create or replace function public.refresh_expense_search_vector(p_expense_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_items text;
begin
  select coalesce(string_agg(description, ' '), '')
    into v_items
    from public.expense_line_items
   where expense_id = p_expense_id;

  update public.expenses
     set search_vector =
       setweight(to_tsvector('english', coalesce(merchant_name, '')), 'A') ||
       setweight(to_tsvector('english', coalesce(v_items, '')), 'B') ||
       setweight(to_tsvector('english', coalesce(notes, '')), 'C')
   where id = p_expense_id;
end;
$$;

create or replace function public.trg_expenses_search_vector()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.search_vector :=
    setweight(to_tsvector('english', coalesce(new.merchant_name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(new.notes, '')), 'C');
  return new;
end;
$$;

drop trigger if exists expenses_search_vector_before_write on public.expenses;
create trigger expenses_search_vector_before_write
  before insert or update of merchant_name, notes on public.expenses
  for each row execute procedure public.trg_expenses_search_vector();

create or replace function public.trg_line_items_refresh_search()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (tg_op = 'DELETE') then
    perform public.refresh_expense_search_vector(old.expense_id);
    return old;
  else
    perform public.refresh_expense_search_vector(new.expense_id);
    return new;
  end if;
end;
$$;

drop trigger if exists line_items_refresh_search_after_write on public.expense_line_items;
create trigger line_items_refresh_search_after_write
  after insert or update or delete on public.expense_line_items
  for each row execute procedure public.trg_line_items_refresh_search();

-- 2.7 Expense Splits
create table if not exists public.expense_splits (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  owed_amount_workspace numeric(14, 2) not null check (owed_amount_workspace >= 0),
  owed_amount_original numeric(14, 2) not null check (owed_amount_original >= 0),
  percentage numeric(6, 3),
  assigned_line_item_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (expense_id, user_id)
);

create index if not exists idx_expense_splits_user
  on public.expense_splits (user_id);

-- 2.8 Settlements
create table if not exists public.settlements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  from_user_id uuid not null references public.profiles (id) on delete restrict,
  to_user_id uuid not null references public.profiles (id) on delete restrict,
  amount numeric(14, 2) not null check (amount > 0),
  currency text not null default 'PHP',
  settled_at timestamptz not null default now(),
  notes text,
  created_by uuid not null references public.profiles (id) on delete restrict,
  check (from_user_id <> to_user_id)
);

create index if not exists idx_settlements_household
  on public.settlements (household_id, settled_at desc);

-- 2.9 Receipt Images (strict 30-day retention; storage_path cleared on expiry/discard)
create table if not exists public.receipt_images (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid references public.expenses (id) on delete set null,
  uploaded_by uuid not null references public.profiles (id) on delete cascade,
  household_id uuid references public.households (id) on delete cascade,
  storage_path text,
  page_index int not null default 0,
  status text not null default 'draft' check (status in ('draft', 'active', 'expired', 'discarded')),
  uploaded_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  image_deleted_at timestamptz
);

create index if not exists idx_receipt_images_expense
  on public.receipt_images (expense_id, page_index);
create index if not exists idx_receipt_images_expiry
  on public.receipt_images (status, expires_at);

-- 2.10 Budgets
create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  household_id uuid references public.households (id) on delete cascade,
  category_id uuid not null references public.categories (id) on delete cascade,
  monthly_limit numeric(14, 2) not null check (monthly_limit > 0),
  currency text not null default 'PHP',
  alert_threshold_pct int not null default 80 check (alert_threshold_pct between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_budgets_personal_unique
  on public.budgets (user_id, category_id)
  where household_id is null;
create unique index if not exists idx_budgets_household_unique
  on public.budgets (household_id, category_id)
  where household_id is not null;

-- -----------------------------------------------------------------------------
-- 3. Security Helpers & RPC Functions
-- -----------------------------------------------------------------------------

create or replace function public.is_household_member(p_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.household_members
     where household_id = p_household_id
       and user_id = auth.uid()
  );
$$;

create or replace function public.is_household_admin(p_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.household_members
     where household_id = p_household_id
       and user_id = auth.uid()
       and role = 'admin'
  );
$$;

-- Safe storage object access helper (validates UUID before casting so non-UUID
-- path segments never throw `invalid input syntax for type uuid`)
create or replace function public.can_access_receipt_object(p_object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_scope text := split_part(p_object_name, '/', 1);
  v_owner text := split_part(p_object_name, '/', 2);
begin
  if auth.uid() is null then
    return false;
  end if;

  if v_scope = 'personal' then
    return v_owner = auth.uid()::text;
  end if;

  if v_scope = 'household'
     and v_owner ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return public.is_household_member(v_owner::uuid);
  end if;

  return false;
end;
$$;

create or replace function public.join_household_by_code(p_invite_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_household_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select id into v_household_id
    from public.households
   where upper(invite_code) = upper(trim(p_invite_code));

  if v_household_id is null then
    raise exception 'Invalid household invite code';
  end if;

  insert into public.household_members (household_id, user_id, role)
  values (v_household_id, auth.uid(), 'member')
  on conflict (household_id, user_id) do nothing;

  return v_household_id;
end;
$$;

grant execute on function public.join_household_by_code(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Row-Level Security (RLS) Policies (scoped to `authenticated`)
-- -----------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.categories enable row level security;
alter table public.expenses enable row level security;
alter table public.expense_line_items enable row level security;
alter table public.expense_splits enable row level security;
alter table public.settlements enable row level security;
alter table public.receipt_images enable row level security;
alter table public.budgets enable row level security;
alter table public.recurring_rules enable row level security;

-- Profiles
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or exists (
      select 1
        from public.household_members hm1
        join public.household_members hm2 on hm1.household_id = hm2.household_id
       where hm1.user_id = auth.uid()
         and hm2.user_id = profiles.id
    )
  );

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Households (include created_by = auth.uid() so INSERT ... RETURNING succeeds
-- before the AFTER INSERT trigger adds the creator to household_members)
drop policy if exists "households_select_member" on public.households;
create policy "households_select_member" on public.households
  for select to authenticated
  using (created_by = auth.uid() or public.is_household_member(id));

drop policy if exists "households_insert_auth" on public.households;
create policy "households_insert_auth" on public.households
  for insert to authenticated
  with check (auth.uid() = created_by);

drop policy if exists "households_update_admin" on public.households;
create policy "households_update_admin" on public.households
  for update to authenticated
  using (public.is_household_admin(id))
  with check (public.is_household_admin(id));

drop policy if exists "households_delete_admin" on public.households;
create policy "households_delete_admin" on public.households
  for delete to authenticated
  using (public.is_household_admin(id));

-- Household Members
drop policy if exists "household_members_select" on public.household_members;
create policy "household_members_select" on public.household_members
  for select to authenticated
  using (public.is_household_member(household_id));

drop policy if exists "household_members_update_admin" on public.household_members;
create policy "household_members_update_admin" on public.household_members
  for update to authenticated
  using (public.is_household_admin(household_id))
  with check (public.is_household_admin(household_id));

drop policy if exists "household_members_delete_admin_or_self" on public.household_members;
create policy "household_members_delete_admin_or_self" on public.household_members
  for delete to authenticated
  using (public.is_household_admin(household_id) or user_id = auth.uid());

-- Categories
drop policy if exists "categories_select" on public.categories;
create policy "categories_select" on public.categories
  for select to authenticated
  using (
    is_system = true
    or (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_member(household_id))
  );

drop policy if exists "categories_insert" on public.categories;
create policy "categories_insert" on public.categories
  for insert to authenticated
  with check (
    is_system = false
    and (
      (household_id is null and user_id = auth.uid())
      or (household_id is not null and public.is_household_admin(household_id))
    )
  );

drop policy if exists "categories_delete" on public.categories;
create policy "categories_delete" on public.categories
  for delete to authenticated
  using (
    is_system = false
    and (
      (household_id is null and user_id = auth.uid())
      or (household_id is not null and public.is_household_admin(household_id))
    )
  );

-- Expenses
drop policy if exists "expenses_select" on public.expenses;
create policy "expenses_select" on public.expenses
  for select to authenticated
  using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_member(household_id))
  );

drop policy if exists "expenses_insert" on public.expenses;
create policy "expenses_insert" on public.expenses
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and (
      household_id is null
      or public.is_household_member(household_id)
    )
  );

drop policy if exists "expenses_update" on public.expenses;
create policy "expenses_update" on public.expenses
  for update to authenticated
  using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and (user_id = auth.uid() or public.is_household_admin(household_id)))
  )
  with check (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and (user_id = auth.uid() or public.is_household_admin(household_id)))
  );

drop policy if exists "expenses_delete" on public.expenses;
create policy "expenses_delete" on public.expenses
  for delete to authenticated
  using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and (user_id = auth.uid() or public.is_household_admin(household_id)))
  );

-- Expense Line Items (inherit parent expense permissions)
drop policy if exists "line_items_select" on public.expense_line_items;
create policy "line_items_select" on public.expense_line_items
  for select to authenticated
  using (
    exists (
      select 1 from public.expenses e
       where e.id = expense_line_items.expense_id
         and ((e.household_id is null and e.user_id = auth.uid())
              or (e.household_id is not null and public.is_household_member(e.household_id)))
    )
  );

drop policy if exists "line_items_write" on public.expense_line_items;
create policy "line_items_write" on public.expense_line_items
  for all to authenticated
  using (
    exists (
      select 1 from public.expenses e
       where e.id = expense_line_items.expense_id
         and ((e.household_id is null and e.user_id = auth.uid())
              or (e.household_id is not null and (e.user_id = auth.uid() or public.is_household_admin(e.household_id))))
    )
  )
  with check (
    exists (
      select 1 from public.expenses e
       where e.id = expense_line_items.expense_id
         and ((e.household_id is null and e.user_id = auth.uid())
              or (e.household_id is not null and (e.user_id = auth.uid() or public.is_household_admin(e.household_id))))
    )
  );

-- Expense Splits
drop policy if exists "splits_select" on public.expense_splits;
create policy "splits_select" on public.expense_splits
  for select to authenticated
  using (
    exists (
      select 1 from public.expenses e
       where e.id = expense_splits.expense_id
         and ((e.household_id is null and e.user_id = auth.uid())
              or (e.household_id is not null and public.is_household_member(e.household_id)))
    )
  );

drop policy if exists "splits_write" on public.expense_splits;
create policy "splits_write" on public.expense_splits
  for all to authenticated
  using (
    exists (
      select 1 from public.expenses e
       where e.id = expense_splits.expense_id
         and ((e.household_id is null and e.user_id = auth.uid())
              or (e.household_id is not null and (e.user_id = auth.uid() or public.is_household_admin(e.household_id))))
    )
  )
  with check (
    exists (
      select 1 from public.expenses e
       where e.id = expense_splits.expense_id
         and ((e.household_id is null and e.user_id = auth.uid())
              or (e.household_id is not null and (e.user_id = auth.uid() or public.is_household_admin(e.household_id))))
    )
  );

-- Settlements
drop policy if exists "settlements_select" on public.settlements;
create policy "settlements_select" on public.settlements
  for select to authenticated
  using (public.is_household_member(household_id));

drop policy if exists "settlements_insert" on public.settlements;
create policy "settlements_insert" on public.settlements
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and public.is_household_member(household_id)
  );

drop policy if exists "settlements_delete" on public.settlements;
create policy "settlements_delete" on public.settlements
  for delete to authenticated
  using (
    created_by = auth.uid()
    or public.is_household_admin(household_id)
  );

-- Receipt Images
drop policy if exists "receipt_images_select" on public.receipt_images;
create policy "receipt_images_select" on public.receipt_images
  for select to authenticated
  using (
    uploaded_by = auth.uid()
    or (household_id is not null and public.is_household_member(household_id))
  );

drop policy if exists "receipt_images_insert" on public.receipt_images;
create policy "receipt_images_insert" on public.receipt_images
  for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and (household_id is null or public.is_household_member(household_id))
  );

drop policy if exists "receipt_images_update" on public.receipt_images;
create policy "receipt_images_update" on public.receipt_images
  for update to authenticated
  using (
    uploaded_by = auth.uid()
    or (household_id is not null and public.is_household_admin(household_id))
  )
  with check (
    (uploaded_by = auth.uid() and (household_id is null or public.is_household_member(household_id)))
    or (household_id is not null and public.is_household_admin(household_id))
  );

drop policy if exists "receipt_images_delete" on public.receipt_images;
create policy "receipt_images_delete" on public.receipt_images
  for delete to authenticated
  using (
    uploaded_by = auth.uid()
    or (household_id is not null and public.is_household_admin(household_id))
  );

-- Budgets
drop policy if exists "budgets_select" on public.budgets;
create policy "budgets_select" on public.budgets
  for select to authenticated
  using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_member(household_id))
  );

drop policy if exists "budgets_write" on public.budgets;
create policy "budgets_write" on public.budgets
  for all to authenticated
  using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_admin(household_id))
  )
  with check (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_admin(household_id))
  );

-- Recurring Rules
drop policy if exists "recurring_rules_select" on public.recurring_rules;
create policy "recurring_rules_select" on public.recurring_rules
  for select to authenticated
  using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_member(household_id))
  );

drop policy if exists "recurring_rules_write" on public.recurring_rules;
create policy "recurring_rules_write" on public.recurring_rules
  for all to authenticated
  using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and (user_id = auth.uid() or public.is_household_admin(household_id)))
  )
  with check (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and (user_id = auth.uid() or public.is_household_admin(household_id)))
  );

-- -----------------------------------------------------------------------------
-- 5. Storage Bucket & Object Policies (`receipts` bucket)
--    Paths: personal/{user_id}/{filename} or household/{household_id}/{filename}
-- -----------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'receipts',
  'receipts',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "receipts_storage_select" on storage.objects;
create policy "receipts_storage_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'receipts'
    and public.can_access_receipt_object(name)
  );

drop policy if exists "receipts_storage_insert" on storage.objects;
create policy "receipts_storage_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'receipts'
    and public.can_access_receipt_object(name)
  );

drop policy if exists "receipts_storage_update" on storage.objects;
create policy "receipts_storage_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'receipts'
    and public.can_access_receipt_object(name)
  )
  with check (
    bucket_id = 'receipts'
    and public.can_access_receipt_object(name)
  );

drop policy if exists "receipts_storage_delete" on storage.objects;
create policy "receipts_storage_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'receipts'
    and public.can_access_receipt_object(name)
  );

-- -----------------------------------------------------------------------------
-- 6. Default System Expense Categories (idempotent)
-- -----------------------------------------------------------------------------

insert into public.categories (name, icon, color, is_system)
select v.name, v.icon, v.color, true
from (
  values
    ('Groceries', 'shopping-cart', '#10b981'),
    ('Dining & Coffee', 'utensils', '#f59e0b'),
    ('Transport & Fuel', 'car', '#3b82f6'),
    ('Utilities & Bills', 'zap', '#8b5cf6'),
    ('Rent & Housing', 'home', '#ec4899'),
    ('Shopping', 'shopping-bag', '#06b6d4'),
    ('Health & Pharmacy', 'heart-pulse', '#ef4444'),
    ('Entertainment', 'film', '#f97316'),
    ('Travel', 'plane', '#0ea5e9'),
    ('Subscriptions', 'repeat', '#6366f1'),
    ('Personal Care', 'sparkles', '#14b8a6'),
    ('Other', 'receipt', '#64748b')
) as v(name, icon, color)
where not exists (
  select 1
    from public.categories c
   where c.is_system = true
     and c.name = v.name
);

-- -----------------------------------------------------------------------------
-- 7. Optional Scheduled Jobs (pg_cron + pg_net)
--    Uncomment and run AFTER storing your Vault secrets:
--      select vault.create_secret('https://<project-ref>.supabase.co', 'klip_project_url');
--      select vault.create_secret('<your-cron-secret>', 'klip_cron_secret');
-- -----------------------------------------------------------------------------
/*
create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

select cron.unschedule(jobid)
  from cron.job
 where jobname in ('klip-cleanup-expired-receipts', 'klip-process-recurring-expenses');

select cron.schedule(
  'klip-cleanup-expired-receipts',
  '0 2 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'klip_project_url') || '/functions/v1/cleanup-expired-receipts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'klip_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

select cron.schedule(
  'klip-process-recurring-expenses',
  '15 0 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'klip_project_url') || '/functions/v1/process-recurring',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'klip_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
*/
