import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

function advanceDate(dateStr: string, frequency: 'weekly' | 'monthly' | 'yearly'): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (frequency === 'weekly') {
    d.setUTCDate(d.getUTCDate() + 7);
  } else if (frequency === 'monthly') {
    d.setUTCMonth(d.getUTCMonth() + 1);
  } else {
    d.setUTCFullYear(d.getUTCFullYear() + 1);
  }
  return d.toISOString().slice(0, 10);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const cronSecret = Deno.env.get('CRON_SECRET');
  const providedSecret = req.headers.get('x-cron-secret');
  if (cronSecret && providedSecret !== cronSecret) {
    return jsonResponse({ error: 'Unauthorized cron invocation' }, 401);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin = createClient(supabaseUrl, serviceRoleKey);

    const today = new Date().toISOString().slice(0, 10);
    const { data: rules, error } = await admin
      .from('recurring_rules')
      .select('*')
      .eq('is_active', true)
      .lte('next_run_date', today);

    if (error) throw error;

    let createdCount = 0;

    for (const rule of rules ?? []) {
      const { data: expense, error: insErr } = await admin
        .from('expenses')
        .insert({
          user_id: rule.user_id,
          household_id: rule.household_id,
          paid_by_user_id: rule.paid_by_user_id,
          merchant_name: rule.merchant_name,
          transaction_date: rule.next_run_date,
          original_currency: rule.currency,
          original_subtotal: rule.amount,
          original_tax: 0,
          original_tip: 0,
          original_discount: 0,
          original_total: rule.amount,
          exchange_rate: 1.0,
          workspace_currency: rule.currency,
          converted_total: rule.amount,
          category_id: rule.category_id,
          payment_method: rule.payment_method,
          notes: rule.notes ? `${rule.notes} (Recurring)` : 'Recurring expense',
          split_type: rule.split_type,
          recurring_rule_id: rule.id,
        })
        .select('id')
        .single();

      if (insErr) throw insErr;

      // Apply configured equal/fixed splits for household recurring rules
      const splits = Array.isArray(rule.split_config?.splits) ? rule.split_config.splits : [];
      if (expense && splits.length > 0) {
        const rows = splits.map((s: { user_id: string; amount: number; percentage?: number }) => ({
          expense_id: expense.id,
          user_id: s.user_id,
          owed_amount_workspace: s.amount,
          owed_amount_original: s.amount,
          percentage: s.percentage ?? null,
        }));
        const { error: splitErr } = await admin.from('expense_splits').insert(rows);
        if (splitErr) throw splitErr;
      }

      const nextDate = advanceDate(rule.next_run_date, rule.frequency);
      const { error: updErr } = await admin
        .from('recurring_rules')
        .update({ next_run_date: nextDate, updated_at: new Date().toISOString() })
        .eq('id', rule.id);
      if (updErr) throw updErr;

      createdCount += 1;
    }

    return jsonResponse({ created_expenses: createdCount, processed_date: today });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Recurring processing failed' },
      500
    );
  }
});
