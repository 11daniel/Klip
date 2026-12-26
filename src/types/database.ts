export type HouseholdRole = 'admin' | 'member';
export type SplitType = 'none' | 'equal' | 'exact' | 'percentage' | 'itemized';
export type ReceiptImageStatus = 'draft' | 'active' | 'expired' | 'discarded';
export type RecurringFrequency = 'weekly' | 'monthly' | 'yearly';
export type ThemePreference = 'system' | 'light' | 'dark';

export interface Profile {
  id: string;
  display_name: string;
  avatar_url: string | null;
  default_currency: string;
  theme_preference: ThemePreference;
  created_at: string;
  updated_at: string;
}

export interface Household {
  id: string;
  name: string;
  default_currency: string;
  invite_code: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface HouseholdMember {
  household_id: string;
  user_id: string;
  role: HouseholdRole;
  joined_at: string;
  profile?: Pick<Profile, 'id' | 'display_name' | 'avatar_url'>;
}

export interface Category {
  id: string;
  user_id: string | null;
  household_id: string | null;
  name: string;
  icon: string;
  color: string;
  is_system: boolean;
}

export interface ExpenseLineItem {
  id: string;
  expense_id: string;
  description: string;
  quantity: number;
  unit_price: number;
  discount: number;
  line_total: number;
  sort_order: number;
}

export interface ExpenseSplit {
  id: string;
  expense_id: string;
  user_id: string;
  owed_amount_workspace: number;
  owed_amount_original: number;
  percentage: number | null;
  assigned_line_item_ids: string[];
}

export interface ReceiptImage {
  id: string;
  expense_id: string | null;
  uploaded_by: string;
  household_id: string | null;
  storage_path: string | null;
  page_index: number;
  status: ReceiptImageStatus;
  uploaded_at: string;
  expires_at: string;
  image_deleted_at: string | null;
}

export interface Expense {
  id: string;
  user_id: string;
  household_id: string | null;
  paid_by_user_id: string;
  merchant_name: string;
  transaction_date: string;
  original_currency: string;
  original_subtotal: number;
  original_tax: number;
  original_tip: number;
  original_discount: number;
  original_total: number;
  exchange_rate: number;
  workspace_currency: string;
  converted_total: number;
  category_id: string | null;
  payment_method: string | null;
  notes: string | null;
  split_type: SplitType;
  ai_confidence: number | null;
  math_mismatch: boolean;
  recurring_rule_id: string | null;
  created_at: string;
  updated_at: string;
  category?: Category | null;
  line_items?: ExpenseLineItem[];
  splits?: ExpenseSplit[];
  receipt_images?: ReceiptImage[];
}

export interface Settlement {
  id: string;
  household_id: string;
  from_user_id: string;
  to_user_id: string;
  amount: number;
  currency: string;
  settled_at: string;
  notes: string | null;
  created_by: string;
}

export interface Budget {
  id: string;
  user_id: string;
  household_id: string | null;
  category_id: string;
  monthly_limit: number;
  currency: string;
  alert_threshold_pct: number;
  category?: Category | null;
}

export interface RecurringRule {
  id: string;
  user_id: string;
  household_id: string | null;
  paid_by_user_id: string;
  merchant_name: string;
  amount: number;
  currency: string;
  category_id: string | null;
  payment_method: string | null;
  notes: string | null;
  frequency: RecurringFrequency;
  next_run_date: string;
  split_type: Exclude<SplitType, 'itemized'>;
  split_config: Record<string, unknown>;
  is_active: boolean;
}

export interface DraftLineItem {
  tempId: string;
  description: string;
  quantity: number;
  unit_price: number;
  discount: number;
  line_total: number;
  confidence: number;
  assignedUserIds: string[];
}

export interface ScanReceiptResponse {
  extracted: {
    merchant_name: string;
    transaction_date: string;
    currency: string;
    subtotal: number;
    tax: number;
    tip: number;
    discount: number;
    total: number;
    payment_method: string | null;
    suggested_category: string;
    overall_confidence: number;
    field_confidences: {
      merchant_name: number;
      transaction_date: number;
      total: number;
      currency: number;
    };
    line_items: Array<{
      description: string;
      quantity: number;
      unit_price: number;
      discount: number;
      line_total: number;
      confidence: number;
    }>;
  };
  validation: {
    math_mismatch: boolean;
    low_confidence_fields: string[];
    warnings: string[];
  };
  fx: {
    original_currency: string;
    workspace_currency: string;
    exchange_rate: number;
    converted_total: number;
  };
  duplicate_candidates: Array<{
    id: string;
    merchant_name: string;
    transaction_date: string;
    original_total: number;
    original_currency: string;
  }>;
  receipt_image_ids: string[];
}
