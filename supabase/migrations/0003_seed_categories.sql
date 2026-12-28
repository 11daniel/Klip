-- =============================================================================
-- Default System Expense Categories (idempotent)
-- =============================================================================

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
