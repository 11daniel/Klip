import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  AlertTriangle,
  Check,
  Copy,
  Plus,
  Trash2,
  X,
} from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { DraftLineItem, SplitType } from '@/types/database';
import { convertAmount, formatCurrency } from '@/domain/currency';
import {
  calculateLineTotal,
  reconcileReceiptTotals,
} from '@/domain/receiptMath';
import {
  calculateEqualSplit,
  calculateItemizedSplit,
  SplitAllocation,
} from '@/domain/splitting';
import {
  discardReceiptDraft,
  saveVerifiedExpense,
} from '@/services/receiptService';

export default function ReceiptReviewScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const {
    activeScanDraft,
    setActiveScanDraft,
    categories,
    members,
    activeCurrency,
    refreshWorkspaceData,
  } = useWorkspace();

  const extracted = activeScanDraft?.response.extracted;
  const fx = activeScanDraft?.response.fx;
  const validation = activeScanDraft?.response.validation;
  const duplicates = activeScanDraft?.response.duplicate_candidates ?? [];
  const householdId = activeScanDraft?.householdId ?? null;

  const matchedCategory = categories.find(
    (c) => c.name.toLowerCase() === extracted?.suggested_category.toLowerCase()
  );

  const [merchantName, setMerchantName] = useState(extracted?.merchant_name ?? '');
  const [txDate, setTxDate] = useState(
    extracted?.transaction_date ?? new Date().toISOString().slice(0, 10)
  );
  const [originalCurrency, setOriginalCurrency] = useState(
    fx?.original_currency ?? activeCurrency
  );
  const [exchangeRate] = useState(fx?.exchange_rate ?? 1.0);
  const [subtotal, setSubtotal] = useState(String(extracted?.subtotal ?? 0));
  const [tax, setTax] = useState(String(extracted?.tax ?? 0));
  const [tip, setTip] = useState(String(extracted?.tip ?? 0));
  const [discount, setDiscount] = useState(String(extracted?.discount ?? 0));
  const [total, setTotal] = useState(String(extracted?.total ?? 0));
  const [paymentMethod, setPaymentMethod] = useState(extracted?.payment_method ?? '');
  const [categoryId, setCategoryId] = useState<string | null>(
    matchedCategory?.id ?? categories[0]?.id ?? null
  );
  const [notes, setNotes] = useState('');
  const [splitType, setSplitType] = useState<SplitType>(
    householdId ? 'equal' : 'none'
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const allMemberIds = useMemo(() => members.map((m) => m.user_id), [members]);

  const [lineItems, setLineItems] = useState<DraftLineItem[]>(() =>
    (extracted?.line_items ?? []).map((li, idx) => ({
      tempId: `li_${idx}_${Date.now()}`,
      description: li.description,
      quantity: li.quantity,
      unit_price: li.unit_price,
      discount: li.discount,
      line_total: li.line_total,
      confidence: li.confidence,
      assignedUserIds: allMemberIds,
    }))
  );

  const liveMath = useMemo(
    () =>
      reconcileReceiptTotals({
        subtotal: Number(subtotal) || 0,
        tax: Number(tax) || 0,
        tip: Number(tip) || 0,
        discount: Number(discount) || 0,
        total: Number(total) || 0,
        lineItems,
      }),
    [subtotal, tax, tip, discount, total, lineItems]
  );

  const convertedTotal = useMemo(
    () => convertAmount(Number(total) || 0, exchangeRate),
    [total, exchangeRate]
  );

  const computedSplits: SplitAllocation[] = useMemo(() => {
    if (!householdId || splitType === 'none' || allMemberIds.length === 0) return [];
    if (splitType === 'itemized') {
      return calculateItemizedSplit(
        convertedTotal,
        lineItems.map((li) => ({
          id: li.tempId,
          lineTotal: convertAmount(li.line_total, exchangeRate),
          assignedUserIds: li.assignedUserIds,
        })),
        allMemberIds
      );
    }
    return calculateEqualSplit(convertedTotal, allMemberIds);
  }, [householdId, splitType, allMemberIds, convertedTotal, lineItems, exchangeRate]);

  if (!activeScanDraft || !extracted) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <Text className="text-base font-semibold text-slate-700 dark:text-slate-200 mb-3">
          No scanned receipt draft to review.
        </Text>
        <TouchableOpacity
          onPress={() => router.back()}
          className="rounded-xl bg-emerald-600 px-5 py-3"
        >
          <Text className="text-white font-semibold">Go Back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const lowConfidenceSet = new Set(validation?.low_confidence_fields ?? []);

  const updateLineItem = (
    tempId: string,
    patch: Partial<DraftLineItem>
  ) => {
    setLineItems((prev) =>
      prev.map((item) => {
        if (item.tempId !== tempId) return item;
        const next = { ...item, ...patch };
        if (
          patch.quantity !== undefined ||
          patch.unit_price !== undefined ||
          patch.discount !== undefined
        ) {
          next.line_total = calculateLineTotal(
            next.quantity,
            next.unit_price,
            next.discount
          );
        }
        return next;
      })
    );
  };

  const toggleItemMember = (tempId: string, uid: string) => {
    setLineItems((prev) =>
      prev.map((item) => {
        if (item.tempId !== tempId) return item;
        const exists = item.assignedUserIds.includes(uid);
        return {
          ...item,
          assignedUserIds: exists
            ? item.assignedUserIds.filter((id) => id !== uid)
            : [...item.assignedUserIds, uid],
        };
      })
    );
  };

  const addBlankLineItem = () => {
    setLineItems((prev) => [
      ...prev,
      {
        tempId: `li_new_${Date.now()}`,
        description: '',
        quantity: 1,
        unit_price: 0,
        discount: 0,
        line_total: 0,
        confidence: 1,
        assignedUserIds: allMemberIds,
      },
    ]);
  };

  const handleDiscard = async () => {
    try {
      await discardReceiptDraft(activeScanDraft.response.receipt_image_ids);
    } finally {
      setActiveScanDraft(null);
      router.back();
    }
  };

  const handleConfirmSave = async () => {
    if (!user || saving) return;
    setSaveError(null);
    if (!merchantName.trim()) {
      const msg = 'Please enter a merchant name.';
      setSaveError(msg);
      Alert.alert('Missing Merchant', msg);
      return;
    }

    setSaving(true);
    try {
      await saveVerifiedExpense({
        userId: user.id,
        householdId,
        paidByUserId: user.id,
        merchantName,
        transactionDate: txDate,
        originalCurrency,
        originalSubtotal: Number(subtotal) || 0,
        originalTax: Number(tax) || 0,
        originalTip: Number(tip) || 0,
        originalDiscount: Number(discount) || 0,
        originalTotal: Number(total) || 0,
        exchangeRate,
        workspaceCurrency: activeCurrency,
        convertedTotal,
        categoryId,
        paymentMethod: paymentMethod.trim() || null,
        notes: notes.trim() || null,
        splitType: householdId ? splitType : 'none',
        aiConfidence: extracted.overall_confidence,
        mathMismatch: liveMath.mathMismatch,
        lineItems,
        splits: computedSplits,
        receiptImageIds: activeScanDraft.response.receipt_image_ids,
      });

      setActiveScanDraft(null);
      await refreshWorkspaceData();
      router.replace('/(tabs)');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save expense';
      setSaveError(msg);
      Alert.alert('Save Failed', msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-950">
      <View className="flex-row items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <TouchableOpacity onPress={handleDiscard} className="flex-row items-center gap-1">
          <X size={18} color="#ef4444" />
          <Text className="text-sm font-semibold text-red-600">Discard</Text>
        </TouchableOpacity>
        <Text className="text-base font-bold text-slate-900 dark:text-white">
          Review Scanned Receipt
        </Text>
        <TouchableOpacity
          onPress={handleConfirmSave}
          disabled={saving}
          className="flex-row items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2"
        >
          {saving ? (
            <ActivityIndicator size="small" color="#ffffff" />
          ) : (
            <>
              <Check size={15} color="#ffffff" />
              <Text className="text-xs font-bold text-white">Save</Text>
            </>
          )}
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerClassName="px-5 py-4 pb-12 max-w-3xl w-full self-center gap-4">
        {saveError && (
          <View className="rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3.5">
            <Text className="text-xs font-semibold text-red-700 dark:text-red-300">
              {saveError}
            </Text>
          </View>
        )}
        {/* Receipt Preview Strip */}
        {activeScanDraft.localPreviewUris.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="flex-row gap-3">
            {activeScanDraft.localPreviewUris.map((uri, i) => (
              <Image
                key={`${uri}-${i}`}
                source={{ uri }}
                className="w-32 h-44 rounded-2xl border border-slate-200 dark:border-slate-700"
                resizeMode="cover"
              />
            ))}
          </ScrollView>
        )}

        {/* Duplicate Warning */}
        {duplicates.length > 0 && (
          <View className="rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-4 flex-row gap-2.5">
            <Copy size={18} color="#dc2626" />
            <View className="flex-1">
              <Text className="text-sm font-bold text-red-800 dark:text-red-300">
                Possible Duplicate Receipt Detected
              </Text>
              <Text className="text-xs text-red-700 dark:text-red-300 mt-0.5">
                Matches existing expense: {duplicates[0].merchant_name} on{' '}
                {duplicates[0].transaction_date} (
                {formatCurrency(duplicates[0].original_total, duplicates[0].original_currency)}).
              </Text>
            </View>
          </View>
        )}

        {/* Math Mismatch / Low Confidence Warnings */}
        {(liveMath.mathMismatch || lowConfidenceSet.size > 0) && (
          <View className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-4 flex-row gap-2.5">
            <AlertTriangle size={18} color="#d97706" />
            <View className="flex-1 gap-1">
              <Text className="text-sm font-bold text-amber-900 dark:text-amber-200">
                Please Verify Highlighted Fields
              </Text>
              {liveMath.warnings.map((w, idx) => (
                <Text key={idx} className="text-xs text-amber-800 dark:text-amber-300">
                  • {w}
                </Text>
              ))}
              {lowConfidenceSet.size > 0 && (
                <Text className="text-xs text-amber-800 dark:text-amber-300">
                  • Low OCR confidence on: {Array.from(lowConfidenceSet).join(', ')}
                </Text>
              )}
            </View>
          </View>
        )}

        {/* Header Fields */}
        <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 gap-3">
          <Text className="text-base font-bold text-slate-900 dark:text-white">
            Receipt Details
          </Text>

          <View>
            <Text className="text-xs font-semibold text-slate-500 mb-1">Merchant</Text>
            <TextInput
              value={merchantName}
              onChangeText={setMerchantName}
              className={`rounded-xl border px-3.5 py-2.5 text-sm text-slate-900 dark:text-white ${
                lowConfidenceSet.has('merchant_name')
                  ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
              }`}
            />
          </View>

          <View className="flex-row gap-3">
            <View className="flex-1">
              <Text className="text-xs font-semibold text-slate-500 mb-1">
                Date (YYYY-MM-DD)
              </Text>
              <TextInput
                value={txDate}
                onChangeText={setTxDate}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              />
            </View>
            <View className="w-28">
              <Text className="text-xs font-semibold text-slate-500 mb-1">Currency</Text>
              <TextInput
                value={originalCurrency}
                onChangeText={(v) => setOriginalCurrency(v.toUpperCase())}
                maxLength={3}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              />
            </View>
          </View>

          <View className="flex-row gap-2">
            {[
              { label: 'Subtotal', value: subtotal, setter: setSubtotal },
              { label: 'Tax', value: tax, setter: setTax },
              { label: 'Tip', value: tip, setter: setTip },
              { label: 'Discount', value: discount, setter: setDiscount },
            ].map((f) => (
              <View key={f.label} className="flex-1">
                <Text className="text-[11px] font-semibold text-slate-500 mb-1">
                  {f.label}
                </Text>
                <TextInput
                  value={f.value}
                  onChangeText={f.setter}
                  keyboardType="decimal-pad"
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-xs text-slate-900 dark:text-white"
                />
              </View>
            ))}
          </View>

          <View className="flex-row items-end gap-3">
            <View className="flex-1">
              <Text className="text-xs font-semibold text-slate-500 mb-1">
                Grand Total ({originalCurrency})
              </Text>
              <TextInput
                value={total}
                onChangeText={setTotal}
                keyboardType="decimal-pad"
                className={`rounded-xl border px-3.5 py-2.5 text-base font-bold text-slate-900 dark:text-white ${
                  liveMath.mathMismatch || lowConfidenceSet.has('total')
                    ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
                }`}
              />
            </View>
            {originalCurrency !== activeCurrency && (
              <View className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2.5">
                <Text className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  Converted ({activeCurrency})
                </Text>
                <Text className="text-sm font-bold text-emerald-700 dark:text-emerald-200">
                  {formatCurrency(convertedTotal, activeCurrency)}
                </Text>
              </View>
            )}
          </View>

          <View>
            <Text className="text-xs font-semibold text-slate-500 mb-1.5">Category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="flex-row gap-2">
              {categories.map((cat) => (
                <TouchableOpacity
                  key={cat.id}
                  onPress={() => setCategoryId(cat.id)}
                  className={`rounded-full px-3 py-1.5 border ${
                    categoryId === cat.id
                      ? 'bg-emerald-600 border-emerald-600'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold ${
                      categoryId === cat.id
                        ? 'text-white'
                        : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {cat.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>

          <View className="flex-row gap-3">
            <View className="flex-1">
              <Text className="text-xs font-semibold text-slate-500 mb-1">
                Payment Method
              </Text>
              <TextInput
                value={paymentMethod}
                onChangeText={setPaymentMethod}
                placeholder="Cash, Visa, GCash..."
                placeholderTextColor="#94a3b8"
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              />
            </View>
            <View className="flex-1">
              <Text className="text-xs font-semibold text-slate-500 mb-1">Notes</Text>
              <TextInput
                value={notes}
                onChangeText={setNotes}
                placeholder="Optional note"
                placeholderTextColor="#94a3b8"
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              />
            </View>
          </View>
        </View>

        {/* Household Split Selector */}
        {householdId && members.length > 0 && (
          <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 gap-3">
            <Text className="text-base font-bold text-slate-900 dark:text-white">
              Household Split
            </Text>
            <View className="flex-row gap-2">
              {(['equal', 'itemized', 'none'] as const).map((mode) => (
                <TouchableOpacity
                  key={mode}
                  onPress={() => setSplitType(mode)}
                  className={`flex-1 rounded-xl py-2.5 items-center border ${
                    splitType === mode
                      ? 'bg-emerald-600 border-emerald-600'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Text
                    className={`text-xs font-bold capitalize ${
                      splitType === mode
                        ? 'text-white'
                        : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {mode === 'itemized' ? 'Per Line Item' : mode}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {computedSplits.length > 0 && (
              <View className="rounded-2xl bg-slate-50 dark:bg-slate-800/70 p-3 gap-1.5">
                {computedSplits.map((s) => {
                  const name =
                    members.find((m) => m.user_id === s.userId)?.profile?.display_name ??
                    'Member';
                  return (
                    <View key={s.userId} className="flex-row justify-between">
                      <Text className="text-xs text-slate-700 dark:text-slate-200">
                        {name}
                      </Text>
                      <Text className="text-xs font-bold text-emerald-600">
                        {formatCurrency(s.amount, activeCurrency)}
                      </Text>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        )}

        {/* Line Items Editor */}
        <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 gap-3">
          <View className="flex-row items-center justify-between">
            <Text className="text-base font-bold text-slate-900 dark:text-white">
              Line Items ({lineItems.length})
            </Text>
            <TouchableOpacity
              onPress={addBlankLineItem}
              className="flex-row items-center gap-1 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 px-3 py-1.5"
            >
              <Plus size={14} color="#059669" />
              <Text className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                Add Item
              </Text>
            </TouchableOpacity>
          </View>

          {lineItems.map((item, idx) => (
            <View
              key={item.tempId}
              className={`rounded-2xl border p-3 gap-2 ${
                item.confidence < 0.8
                  ? 'border-amber-400 bg-amber-50/40 dark:bg-amber-950/20'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              <View className="flex-row items-center gap-2">
                <TextInput
                  value={item.description}
                  onChangeText={(v) => updateLineItem(item.tempId, { description: v })}
                  placeholder={`Item #${idx + 1}`}
                  placeholderTextColor="#94a3b8"
                  className="flex-1 text-sm font-semibold text-slate-900 dark:text-white"
                />
                <TouchableOpacity
                  onPress={() =>
                    setLineItems((prev) => prev.filter((li) => li.tempId !== item.tempId))
                  }
                >
                  <Trash2 size={15} color="#ef4444" />
                </TouchableOpacity>
              </View>

              <View className="flex-row gap-2">
                <TextInput
                  value={String(item.quantity)}
                  onChangeText={(v) =>
                    updateLineItem(item.tempId, { quantity: Number(v) || 0 })
                  }
                  keyboardType="decimal-pad"
                  placeholder="Qty"
                  className="w-16 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs text-slate-900 dark:text-white"
                />
                <TextInput
                  value={String(item.unit_price)}
                  onChangeText={(v) =>
                    updateLineItem(item.tempId, { unit_price: Number(v) || 0 })
                  }
                  keyboardType="decimal-pad"
                  placeholder="Unit"
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs text-slate-900 dark:text-white"
                />
                <TextInput
                  value={String(item.line_total)}
                  onChangeText={(v) =>
                    updateLineItem(item.tempId, { line_total: Number(v) || 0 })
                  }
                  keyboardType="decimal-pad"
                  placeholder="Total"
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs font-bold text-slate-900 dark:text-white"
                />
              </View>

              {/* Per-line-item member assignment chips */}
              {householdId && splitType === 'itemized' && members.length > 0 && (
                <View className="flex-row flex-wrap gap-1.5 pt-1">
                  {members.map((m) => {
                    const assigned = item.assignedUserIds.includes(m.user_id);
                    return (
                      <TouchableOpacity
                        key={m.user_id}
                        onPress={() => toggleItemMember(item.tempId, m.user_id)}
                        className={`rounded-full px-2.5 py-1 ${
                          assigned
                            ? 'bg-emerald-600'
                            : 'bg-slate-100 dark:bg-slate-800'
                        }`}
                      >
                        <Text
                          className={`text-[11px] font-semibold ${
                            assigned
                              ? 'text-white'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {m.profile?.display_name || 'Member'}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
