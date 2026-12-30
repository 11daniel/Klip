import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { X } from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { calculateEqualSplit } from '@/domain/splitting';
import { saveVerifiedExpense } from '@/services/receiptService';

export default function NewManualExpenseScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const {
    activeHouseholdId,
    activeCurrency,
    categories,
    members,
    refreshWorkspaceData,
  } = useWorkspace();

  const [merchantName, setMerchantName] = useState('');
  const [amount, setAmount] = useState('');
  const [txDate, setTxDate] = useState(new Date().toISOString().slice(0, 10));
  const [categoryId, setCategoryId] = useState<string | null>(categories[0]?.id ?? null);
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [notes, setNotes] = useState('');
  const [splitEqually, setSplitEqually] = useState(Boolean(activeHouseholdId));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleSave = async () => {
    if (!user || saving) return;
    setSaveError(null);
    const numericTotal = Number(amount);
    if (!merchantName.trim() || !Number.isFinite(numericTotal) || numericTotal <= 0) {
      const msg = 'Enter a merchant name and positive amount.';
      setSaveError(msg);
      Alert.alert('Invalid Input', msg);
      return;
    }

    setSaving(true);
    try {
      const splits =
        activeHouseholdId && splitEqually
          ? calculateEqualSplit(
              numericTotal,
              members.map((m) => m.user_id)
            )
          : [];

      await saveVerifiedExpense({
        userId: user.id,
        householdId: activeHouseholdId,
        paidByUserId: user.id,
        merchantName,
        transactionDate: txDate,
        originalCurrency: activeCurrency,
        originalSubtotal: numericTotal,
        originalTax: 0,
        originalTip: 0,
        originalDiscount: 0,
        originalTotal: numericTotal,
        exchangeRate: 1.0,
        workspaceCurrency: activeCurrency,
        convertedTotal: numericTotal,
        categoryId,
        paymentMethod: paymentMethod.trim() || null,
        notes: notes.trim() || null,
        splitType: activeHouseholdId && splitEqually ? 'equal' : 'none',
        aiConfidence: null,
        mathMismatch: false,
        lineItems: [],
        splits,
        receiptImageIds: [],
      });

      await refreshWorkspaceData();
      router.back();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save';
      setSaveError(msg);
      Alert.alert('Save Failed', msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-950">
      <View className="flex-row items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <TouchableOpacity onPress={() => router.back()}>
          <X size={20} color="#64748b" />
        </TouchableOpacity>
        <Text className="text-base font-bold text-slate-900 dark:text-white">
          Manual Expense
        </Text>
        <View className="w-5" />
      </View>

      <ScrollView contentContainerClassName="px-5 py-5 max-w-2xl w-full self-center gap-4">
        {saveError && (
          <View className="rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3.5">
            <Text className="text-xs font-semibold text-red-700 dark:text-red-300">
              {saveError}
            </Text>
          </View>
        )}
        <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 gap-4">
          <View>
            <Text className="text-xs font-semibold text-slate-500 mb-1">Merchant / Payee</Text>
            <TextInput
              value={merchantName}
              onChangeText={setMerchantName}
              placeholder="e.g. Local Market, Jeepney, Street Food"
              placeholderTextColor="#94a3b8"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-3 text-sm text-slate-900 dark:text-white"
            />
          </View>

          <View className="flex-row gap-3">
            <View className="flex-1">
              <Text className="text-xs font-semibold text-slate-500 mb-1">
                Amount ({activeCurrency})
              </Text>
              <TextInput
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
                placeholder="0.00"
                placeholderTextColor="#94a3b8"
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-3 text-base font-bold text-slate-900 dark:text-white"
              />
            </View>
            <View className="flex-1">
              <Text className="text-xs font-semibold text-slate-500 mb-1">Date</Text>
              <TextInput
                value={txDate}
                onChangeText={setTxDate}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-3 text-sm text-slate-900 dark:text-white"
              />
            </View>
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

          <View>
            <Text className="text-xs font-semibold text-slate-500 mb-1">Payment Method</Text>
            <TextInput
              value={paymentMethod}
              onChangeText={setPaymentMethod}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
            />
          </View>

          <View>
            <Text className="text-xs font-semibold text-slate-500 mb-1">Notes</Text>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder="Optional description"
              placeholderTextColor="#94a3b8"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
            />
          </View>

          {activeHouseholdId && (
            <TouchableOpacity
              onPress={() => setSplitEqually((v) => !v)}
              className={`rounded-xl border p-3.5 ${
                splitEqually
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              <Text className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                {splitEqually
                  ? '✓ Split equally among all household members'
                  : 'Tap to split equally among household members'}
              </Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            onPress={handleSave}
            disabled={saving}
            className="rounded-xl bg-emerald-600 py-3.5 items-center mt-2"
          >
            {saving ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text className="text-base font-bold text-white">Save Expense</Text>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
