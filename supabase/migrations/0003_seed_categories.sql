-- =============================================================================
-- Default System Expense Categories
-- =============================================================================

insert into public.categories (name, icon, color, is_system) values
  ('Groceries', 'shopping-cart', '#10b981', true),
  ('Dining & Coffee', 'utensils', '#f59e0b', true),
  ('Transport & Fuel', 'car', '#3b82f6', true),
  ('Utilities & Bills', 'zap', '#8b5cf6', true),
  ('Rent & Housing', 'home', '#ec4899', true),
  ('Shopping', 'shopping-bag', '#06b6d4', true),
  ('Health & Pharmacy', 'heart-pulse', '#ef4444', true),
  ('Entertainment', 'film', '#f97316', true),
  ('Travel', 'plane', '#0ea5e9', true),
  ('Subscriptions', 'repeat', '#6366f1', true),
  ('Personal Care', 'sparkles', '#14b8a6', true),
  ('Other', 'receipt', '#64748b', true);
