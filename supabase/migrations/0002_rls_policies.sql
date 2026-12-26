-- =============================================================================
-- Klip Row-Level Security (RLS) Policies & Storage Policies
-- Enforces Personal workspace isolation and Household Admin/Member roles
-- =============================================================================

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

-- Enable RLS on all tables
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

-- Profiles: users can view their own profile and profiles of shared household members
create policy "profiles_select" on public.profiles
  for select using (
    id = auth.uid()
    or exists (
      select 1
        from public.household_members hm1
        join public.household_members hm2 on hm1.household_id = hm2.household_id
       where hm1.user_id = auth.uid()
         and hm2.user_id = profiles.id
    )
  );

create policy "profiles_update_own" on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid());

-- Households
create policy "households_select_member" on public.households
  for select using (public.is_household_member(id));

create policy "households_insert_auth" on public.households
  for insert with check (auth.uid() = created_by);

create policy "households_update_admin" on public.households
  for update using (public.is_household_admin(id))
  with check (public.is_household_admin(id));

create policy "households_delete_admin" on public.households
  for delete using (public.is_household_admin(id));

-- Household Members
create policy "household_members_select" on public.household_members
  for select using (public.is_household_member(household_id));

create policy "household_members_update_admin" on public.household_members
  for update using (public.is_household_admin(household_id))
  with check (public.is_household_admin(household_id));

create policy "household_members_delete_admin_or_self" on public.household_members
  for delete using (public.is_household_admin(household_id) or user_id = auth.uid());

-- Categories
create policy "categories_select" on public.categories
  for select using (
    is_system = true
    or (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_member(household_id))
  );

create policy "categories_insert" on public.categories
  for insert with check (
    is_system = false
    and (
      (household_id is null and user_id = auth.uid())
      or (household_id is not null and public.is_household_admin(household_id))
    )
  );

create policy "categories_delete" on public.categories
  for delete using (
    is_system = false
    and (
      (household_id is null and user_id = auth.uid())
      or (household_id is not null and public.is_household_admin(household_id))
    )
  );

-- Expenses
create policy "expenses_select" on public.expenses
  for select using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_member(household_id))
  );

create policy "expenses_insert" on public.expenses
  for insert with check (
    user_id = auth.uid()
    and (
      household_id is null
      or public.is_household_member(household_id)
    )
  );

create policy "expenses_update" on public.expenses
  for update using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and (user_id = auth.uid() or public.is_household_admin(household_id)))
  );

create policy "expenses_delete" on public.expenses
  for delete using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and (user_id = auth.uid() or public.is_household_admin(household_id)))
  );

-- Expense Line Items (inherit parent expense access)
create policy "line_items_select" on public.expense_line_items
  for select using (
    exists (
      select 1 from public.expenses e
       where e.id = expense_line_items.expense_id
         and ((e.household_id is null and e.user_id = auth.uid())
              or (e.household_id is not null and public.is_household_member(e.household_id)))
    )
  );

create policy "line_items_write" on public.expense_line_items
  for all using (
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
create policy "splits_select" on public.expense_splits
  for select using (
    exists (
      select 1 from public.expenses e
       where e.id = expense_splits.expense_id
         and ((e.household_id is null and e.user_id = auth.uid())
              or (e.household_id is not null and public.is_household_member(e.household_id)))
    )
  );

create policy "splits_write" on public.expense_splits
  for all using (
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
create policy "settlements_select" on public.settlements
  for select using (public.is_household_member(household_id));

create policy "settlements_insert" on public.settlements
  for insert with check (
    created_by = auth.uid()
    and public.is_household_member(household_id)
  );

create policy "settlements_delete" on public.settlements
  for delete using (
    created_by = auth.uid()
    or public.is_household_admin(household_id)
  );

-- Receipt Images
create policy "receipt_images_select" on public.receipt_images
  for select using (
    uploaded_by = auth.uid()
    or (household_id is not null and public.is_household_member(household_id))
  );

create policy "receipt_images_insert" on public.receipt_images
  for insert with check (
    uploaded_by = auth.uid()
    and (household_id is null or public.is_household_member(household_id))
  );

create policy "receipt_images_update" on public.receipt_images
  for update using (
    uploaded_by = auth.uid()
    or (household_id is not null and public.is_household_admin(household_id))
  );

create policy "receipt_images_delete" on public.receipt_images
  for delete using (
    uploaded_by = auth.uid()
    or (household_id is not null and public.is_household_admin(household_id))
  );

-- Budgets (personal: own; household: members view, admins manage)
create policy "budgets_select" on public.budgets
  for select using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_member(household_id))
  );

create policy "budgets_write" on public.budgets
  for all using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_admin(household_id))
  )
  with check (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_admin(household_id))
  );

-- Recurring Rules
create policy "recurring_rules_select" on public.recurring_rules
  for select using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and public.is_household_member(household_id))
  );

create policy "recurring_rules_write" on public.recurring_rules
  for all using (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and (user_id = auth.uid() or public.is_household_admin(household_id)))
  )
  with check (
    (household_id is null and user_id = auth.uid())
    or (household_id is not null and (user_id = auth.uid() or public.is_household_admin(household_id)))
  );

-- =============================================================================
-- Storage Bucket & Object Policies (`receipts` bucket)
-- Paths: personal/{user_id}/{filename} or household/{household_id}/{filename}
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "receipts_storage_select" on storage.objects
  for select using (
    bucket_id = 'receipts'
    and (
      (split_part(name, '/', 1) = 'personal' and split_part(name, '/', 2) = auth.uid()::text)
      or (split_part(name, '/', 1) = 'household' and public.is_household_member(split_part(name, '/', 2)::uuid))
    )
  );

create policy "receipts_storage_insert" on storage.objects
  for insert with check (
    bucket_id = 'receipts'
    and (
      (split_part(name, '/', 1) = 'personal' and split_part(name, '/', 2) = auth.uid()::text)
      or (split_part(name, '/', 1) = 'household' and public.is_household_member(split_part(name, '/', 2)::uuid))
    )
  );

create policy "receipts_storage_delete" on storage.objects
  for delete using (
    bucket_id = 'receipts'
    and (
      (split_part(name, '/', 1) = 'personal' and split_part(name, '/', 2) = auth.uid()::text)
      or (split_part(name, '/', 1) = 'household' and public.is_household_member(split_part(name, '/', 2)::uuid))
    )
  );
