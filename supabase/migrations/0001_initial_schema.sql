-- =============================================================================
-- Klip Initial Schema
-- Tables: profiles, households, household_members, categories, expenses,
--         expense_line_items, expense_splits, settlements, receipt_images,
--         budgets, recurring_rules
-- =============================================================================

create extension if not exists "pgcrypto";

-- 1. Profiles
create table public.profiles (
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
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1), 'User'),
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

-- Backfill profiles for any auth.users created before this migration ran
insert into public.profiles (id, display_name, avatar_url)
select
  u.id,
  coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', split_part(u.email, '@', 1), 'User'),
  u.raw_user_meta_data ->> 'avatar_url'
from auth.users u
on conflict (id) do nothing;

-- 2. Households & Members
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

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) > 0),
  default_currency text not null default 'PHP',
  invite_code text not null unique default public.generate_invite_code(),
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

-- Auto-add creator as household admin
create or replace function public.handle_new_household()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.household_members (household_id, user_id, role)
  values (new.id, new.created_by, 'admin')
  on conflict do nothing;
  return new;
end;
$$;

create trigger on_household_created
  after insert on public.households
  for each row execute procedure public.handle_new_household();

-- 3. Categories
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete cascade,
  household_id uuid references public.households (id) on delete cascade,
  name text not null,
  icon text not null default 'receipt',
  color text not null default '#10b981',
  is_system boolean not null default false,
  created_at timestamptz not null default now()
);

create index idx_categories_scope on public.categories (is_system, user_id, household_id);

-- 4. Recurring Rules
create table public.recurring_rules (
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

create index idx_recurring_rules_due on public.recurring_rules (is_active, next_run_date);

-- 5. Expenses (permanent structured data; survives 30-day image deletion)
create table public.expenses (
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

create index idx_expenses_personal on public.expenses (user_id, transaction_date desc) where household_id is null;
create index idx_expenses_household on public.expenses (household_id, transaction_date desc) where household_id is not null;
create index idx_expenses_category on public.expenses (category_id);
create index idx_expenses_search on public.expenses using gin (search_vector);

-- 6. Expense Line Items
create table public.expense_line_items (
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

create index idx_line_items_expense on public.expense_line_items (expense_id, sort_order);

-- Keep expenses.search_vector in sync with merchant_name, notes, and all line item descriptions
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

create trigger line_items_refresh_search_after_write
  after insert or update or delete on public.expense_line_items
  for each row execute procedure public.trg_line_items_refresh_search();

-- 7. Expense Splits
create table public.expense_splits (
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

create index idx_expense_splits_user on public.expense_splits (user_id);

-- 8. Settlements
create table public.settlements (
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

create index idx_settlements_household on public.settlements (household_id, settled_at desc);

-- 9. Receipt Images (strict 30-day retention; storage_path cleared on expiry)
create table public.receipt_images (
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

create index idx_receipt_images_expense on public.receipt_images (expense_id, page_index);
create index idx_receipt_images_expiry on public.receipt_images (status, expires_at);

-- 10. Budgets
create table public.budgets (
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

create unique index idx_budgets_personal_unique on public.budgets (user_id, category_id) where household_id is null;
create unique index idx_budgets_household_unique on public.budgets (household_id, category_id) where household_id is not null;

-- 11. Helper RPC: join_household_by_code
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
