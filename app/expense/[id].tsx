import React, { useEffect, useState } from 'react';
import {
  Alert,
  Image,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowLeft,
  Clock,
  ImageOff,
  Trash2,
} from 'lucide-react-native';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { formatCurrency } from '@/domain/currency';
import { daysUntilExpiry } from '@/domain/receiptMath';
import { getSignedReceiptUrl } from '@/services/receiptService';

export default function ExpenseDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const { expenses, members, isAdmin, refreshWorkspaceData } = useWorkspace();
  const [signedUrls, setSignedUrls] = useState<string[]>([]);

  const expense = expenses.find((e) => e.id === id);

  useEffect(() => {
    let active = true;
    const loadUrls = async () => {
      if (!expense?.receipt_images) return;
      const urls: string[] = [];
      for (const img of expense.receipt_images) {
        if (img.status === 'active' && img.storage_path) {
          const url = await getSignedReceiptUrl(img.storage_path);
          if (url) urls.push(url);
        }
      }
      if (active) setSignedUrls(urls);
    };
    loadUrls();
    return () => {
      active = false;
    };
  }, [expense]);

  if (!expense) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Text className="text-slate-600 dark:text-slate-300">Expense not found.</Text>
        <TouchableOpacity onPress={() => router.back()} className="mt-4">
          <Text className="text-emerald-600 font-semibold">Go Back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const canDelete = expense.user_id === user?.id || isAdmin;
  const images = expense.receipt_images ?? [];
  const hasExpiredImages = images.some((i) => i.status === 'expired');
  const firstActive = images.find((i) => i.status === 'active');

  const handleDelete = async () => {
    const { error } = await supabase.from('expenses').delete().eq('id', expense.id);
    if (error) {
      Alert.alert('Delete Failed', error.message);
      return;
    }
    await refreshWorkspaceData();
    router.back();
  };

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-950">
      <View className="flex-row items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <TouchableOpacity onPress={() => router.back()} className="flex-row items-center gap-1.5">
          <ArrowLeft size={18} color="#64748b" />
          <Text className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            Back
          </Text>
        </TouchableOpacity>
        <Text className="text-base font-bold text-slate-900 dark:text-white">
          Expense Details
        </Text>
        {canDelete ? (
          <TouchableOpacity onPress={handleDelete}>
            <Trash2 size={18} color="#ef4444" />
          </TouchableOpacity>
        ) : (
          <View className="w-5" />
        )}
      </View>

      <ScrollView contentContainerClassName="px-5 py-5 pb-12 max-w-3xl w-full self-center gap-5">
        {/* Summary Card */}
        <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
          <Text className="text-xs font-semibold uppercase text-emerald-600">
            {expense.category?.name ?? 'Uncategorized'} · {expense.transaction_date}
          </Text>
          <Text className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
            {expense.merchant_name}
          </Text>
          <Text className="text-3xl font-bold text-emerald-600 mt-3">
            {formatCurrency(expense.converted_total, expense.workspace_currency)}
          </Text>
          {expense.original_currency !== expense.workspace_currency && (
            <Text className="text-xs text-slate-500 mt-1">
              Original: {formatCurrency(expense.original_total, expense.original_currency)} (rate{' '}
              {expense.exchange_rate})
            </Text>
          )}

          <View className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 gap-1.5">
            <View className="flex-row justify-between">
              <Text className="text-xs text-slate-500">Subtotal</Text>
              <Text className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {formatCurrency(expense.original_subtotal, expense.original_currency)}
              </Text>
            </View>
            <View className="flex-row justify-between">
              <Text className="text-xs text-slate-500">Tax / Tip / Discount</Text>
              <Text className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {formatCurrency(expense.original_tax, expense.original_currency)} /{' '}
                {formatCurrency(expense.original_tip, expense.original_currency)} / -
                {formatCurrency(expense.original_discount, expense.original_currency)}
              </Text>
            </View>
            {expense.payment_method && (
              <View className="flex-row justify-between">
                <Text className="text-xs text-slate-500">Payment Method</Text>
                <Text className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {expense.payment_method}
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* Receipt Image Retention Card */}
        <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <Text className="text-base font-bold text-slate-900 dark:text-white mb-3">
            Receipt Image
          </Text>

          {hasExpiredImages && !firstActive ? (
            <View className="rounded-2xl bg-slate-100 dark:bg-slate-800 p-6 items-center gap-2">
              <ImageOff size={28} color="#64748b" />
              <Text className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Receipt image expired (30-day policy)
              </Text>
              <Text className="text-xs text-slate-500 dark:text-slate-400 text-center">
                The original photo was permanently deleted after 30 days. All scanned items and totals are preserved forever.
              </Text>
            </View>
          ) : firstActive ? (
            <View className="gap-3">
              <View className="flex-row items-center gap-1.5">
                <Clock size={14} color="#059669" />
                <Text className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  Auto-deletes in {daysUntilExpiry(firstActive.expires_at)} days
                </Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="flex-row gap-3">
                {signedUrls.map((url, idx) => (
                  <Image
                    key={idx}
                    source={{ uri: url }}
                    className="w-56 h-72 rounded-2xl border border-slate-200 dark:border-slate-700"
                    resizeMode="cover"
                  />
                ))}
              </ScrollView>
            </View>
          ) : (
            <Text className="text-xs text-slate-500">
              No receipt image attached (manual entry).
            </Text>
          )}
        </View>

        {/* Line Items */}
        {expense.line_items && expense.line_items.length > 0 && (
          <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
            <Text className="text-base font-bold text-slate-900 dark:text-white mb-3">
              Scanned Line Items ({expense.line_items.length})
            </Text>
            {expense.line_items.map((item) => (
              <View
                key={item.id}
                className="flex-row items-center justify-between py-2.5 border-b border-slate-100 dark:border-slate-800"
              >
                <View className="flex-1 pr-3">
                  <Text className="text-sm font-medium text-slate-800 dark:text-slate-100">
                    {item.description}
                  </Text>
                  <Text className="text-xs text-slate-500">
                    {item.quantity} × {formatCurrency(item.unit_price, expense.original_currency)}
                  </Text>
                </View>
                <Text className="text-sm font-bold text-slate-900 dark:text-white">
                  {formatCurrency(item.line_total, expense.original_currency)}
                </Text>
              </View>
            ))}
          </View>
        )}

        {/* Splits */}
        {expense.splits && expense.splits.length > 0 && (
          <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
            <Text className="text-base font-bold text-slate-900 dark:text-white mb-3">
              Split Breakdown ({expense.split_type})
            </Text>
            {expense.splits.map((s) => {
              const name =
                members.find((m) => m.user_id === s.user_id)?.profile?.display_name ??
                'Member';
              return (
                <View
                  key={s.id}
                  className="flex-row items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800"
                >
                  <Text className="text-sm text-slate-800 dark:text-slate-200">{name}</Text>
                  <Text className="text-sm font-bold text-emerald-600">
                    {formatCurrency(s.owed_amount_workspace, expense.workspace_currency)}
                  </Text>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
