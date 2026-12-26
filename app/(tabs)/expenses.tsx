import React, { useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Download, Plus, Search } from 'lucide-react-native';
import { useWorkspace } from '@/context/WorkspaceContext';
import { WorkspaceSwitcher } from '@/components/WorkspaceSwitcher';
import { ExpenseCard } from '@/components/ExpenseCard';
import { exportExpensesToCsvFile } from '@/services/exportService';
import { formatCurrency } from '@/domain/currency';

export default function ExpensesScreen() {
  const router = useRouter();
  const { expenses, categories, activeCurrency } = useWorkspace();
  const [query, setQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return expenses.filter((exp) => {
      if (selectedCategoryId && exp.category_id !== selectedCategoryId) {
        return false;
      }
      if (!q) return true;
      const inMerchant = exp.merchant_name.toLowerCase().includes(q);
      const inNotes = (exp.notes ?? '').toLowerCase().includes(q);
      const inLineItems = (exp.line_items ?? []).some((li) =>
        li.description.toLowerCase().includes(q)
      );
      return inMerchant || inNotes || inLineItems;
    });
  }, [expenses, query, selectedCategoryId]);

  const filteredTotal = useMemo(
    () => filtered.reduce((sum, e) => sum + Number(e.converted_total || 0), 0),
    [filtered]
  );

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      await exportExpensesToCsvFile(filtered);
    } catch (err) {
      Alert.alert('Export failed', err instanceof Error ? err.message : 'Unable to export CSV');
    } finally {
      setExporting(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-950">
      <ScrollView contentContainerClassName="px-5 pt-4 pb-10 max-w-4xl w-full self-center">
        <View className="flex-row items-center justify-between mb-3">
          <Text className="text-2xl font-bold text-slate-900 dark:text-white">
            Expenses
          </Text>
          <View className="flex-row items-center gap-2">
            <TouchableOpacity
              onPress={handleExportCsv}
              disabled={exporting || filtered.length === 0}
              className="flex-row items-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2"
            >
              <Download size={14} color="#059669" />
              <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                CSV
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => router.push('/expense/new')}
              className="flex-row items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2"
            >
              <Plus size={14} color="#ffffff" />
              <Text className="text-xs font-semibold text-white">Add</Text>
            </TouchableOpacity>
          </View>
        </View>

        <WorkspaceSwitcher />

        {/* Search bar (searches merchants, notes, and individual line items) */}
        <View className="flex-row items-center rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 mt-4">
          <Search size={16} color="#94a3b8" />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search merchants, notes, or line items (e.g. milk, coffee)..."
            placeholderTextColor="#94a3b8"
            className="flex-1 ml-2.5 text-sm text-slate-900 dark:text-white"
          />
        </View>

        {/* Category filter chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="flex-row gap-2 py-3"
        >
          <TouchableOpacity
            onPress={() => setSelectedCategoryId(null)}
            className={`rounded-full px-3 py-1.5 border ${
              selectedCategoryId === null
                ? 'bg-slate-900 dark:bg-white border-slate-900 dark:border-white'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Text
              className={`text-xs font-semibold ${
                selectedCategoryId === null
                  ? 'text-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              All
            </Text>
          </TouchableOpacity>
          {categories.map((cat) => {
            const active = selectedCategoryId === cat.id;
            return (
              <TouchableOpacity
                key={cat.id}
                onPress={() => setSelectedCategoryId(active ? null : cat.id)}
                className={`rounded-full px-3 py-1.5 border ${
                  active
                    ? 'bg-emerald-600 border-emerald-600'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    active ? 'text-white' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {cat.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <View className="flex-row items-center justify-between mb-3">
          <Text className="text-xs text-slate-500 dark:text-slate-400">
            Showing {filtered.length} expense{filtered.length === 1 ? '' : 's'}
          </Text>
          <Text className="text-xs font-bold text-slate-700 dark:text-slate-200">
            Total: {formatCurrency(filteredTotal, activeCurrency)}
          </Text>
        </View>

        {filtered.map((exp) => (
          <ExpenseCard
            key={exp.id}
            expense={exp}
            onPress={() => router.push(`/expense/${exp.id}`)}
          />
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
