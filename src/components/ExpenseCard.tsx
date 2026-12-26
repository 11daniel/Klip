import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { AlertTriangle, Clock, ImageOff, Receipt } from 'lucide-react-native';
import { Expense } from '@/types/database';
import { formatCurrency } from '@/domain/currency';
import { daysUntilExpiry } from '@/domain/receiptMath';

interface ExpenseCardProps {
  expense: Expense;
  onPress: () => void;
}

export function ExpenseCard({ expense, onPress }: ExpenseCardProps) {
  const firstImg = expense.receipt_images?.[0];
  const isExpired = firstImg?.status === 'expired';
  const isActiveImg = firstImg?.status === 'active';
  const daysLeft = isActiveImg ? daysUntilExpiry(firstImg.expires_at) : 0;
  const isForeign =
    expense.original_currency.toUpperCase() !== expense.workspace_currency.toUpperCase();

  return (
    <TouchableOpacity
      onPress={onPress}
      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 mb-3"
    >
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-row items-center gap-3 flex-1">
          <View
            className="w-10 h-10 rounded-xl items-center justify-center"
            style={{ backgroundColor: `${expense.category?.color ?? '#10b981'}20` }}
          >
            <Receipt size={18} color={expense.category?.color ?? '#10b981'} />
          </View>
          <View className="flex-1">
            <Text
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
              numberOfLines={1}
            >
              {expense.merchant_name}
            </Text>
            <Text className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {expense.transaction_date} · {expense.category?.name ?? 'Uncategorized'}
              {expense.line_items && expense.line_items.length > 0
                ? ` · ${expense.line_items.length} items`
                : ''}
            </Text>
          </View>
        </View>

        <View className="items-end">
          <Text className="text-base font-bold text-slate-900 dark:text-white">
            {formatCurrency(expense.converted_total, expense.workspace_currency)}
          </Text>
          {isForeign && (
            <Text className="text-xs text-slate-500 dark:text-slate-400">
              {formatCurrency(expense.original_total, expense.original_currency)}
            </Text>
          )}
        </View>
      </View>

      {(isExpired || isActiveImg || expense.math_mismatch || expense.split_type !== 'none') && (
        <View className="flex-row flex-wrap items-center gap-2 mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800">
          {isExpired && (
            <View className="flex-row items-center gap-1 rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-1">
              <ImageOff size={11} color="#64748b" />
              <Text className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Image expired (30d policy)
              </Text>
            </View>
          )}
          {isActiveImg && (
            <View className="flex-row items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1">
              <Clock size={11} color="#059669" />
              <Text className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                Image expires in {daysLeft}d
              </Text>
            </View>
          )}
          {expense.split_type !== 'none' && (
            <View className="rounded-full bg-blue-50 dark:bg-blue-950/50 px-2.5 py-1">
              <Text className="text-[11px] font-medium text-blue-700 dark:text-blue-300 capitalize">
                Split: {expense.split_type}
              </Text>
            </View>
          )}
          {expense.math_mismatch && (
            <View className="flex-row items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-950/50 px-2.5 py-1">
              <AlertTriangle size={11} color="#d97706" />
              <Text className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                Total adjusted
              </Text>
            </View>
          )}
        </View>
      )}
    </TouchableOpacity>
  );
}
