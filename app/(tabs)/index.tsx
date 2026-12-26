import React, { useMemo } from 'react';
import {
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  AlertTriangle,
  Camera,
  CloudUpload,
  Moon,
  Plus,
  Sun,
} from 'lucide-react-native';
import { useWorkspace } from '@/context/WorkspaceContext';
import { WorkspaceSwitcher } from '@/components/WorkspaceSwitcher';
import { ExpenseCard } from '@/components/ExpenseCard';
import { formatCurrency } from '@/domain/currency';

export default function DashboardScreen() {
  const router = useRouter();
  const {
    activeHousehold,
    activeCurrency,
    expenses,
    budgets,
    queuedJobs,
    isOnline,
    loadingData,
    refreshWorkspaceData,
    syncOfflineQueue,
    toggleTheme,
    colorScheme,
  } = useWorkspace();

  const currentMonth = new Date().toISOString().slice(0, 7);

  const monthExpenses = useMemo(
    () => expenses.filter((e) => e.transaction_date.startsWith(currentMonth)),
    [expenses, currentMonth]
  );

  const monthTotal = useMemo(
    () => monthExpenses.reduce((sum, e) => sum + Number(e.converted_total || 0), 0),
    [monthExpenses]
  );

  const budgetStatuses = useMemo(() => {
    return budgets.map((b) => {
      const spent = monthExpenses
        .filter((e) => e.category_id === b.category_id)
        .reduce((sum, e) => sum + Number(e.converted_total || 0), 0);
      const pct = b.monthly_limit > 0 ? Math.round((spent / b.monthly_limit) * 100) : 0;
      return {
        budget: b,
        spent,
        pct,
        isOver: spent > b.monthly_limit,
        isNear: pct >= b.alert_threshold_pct && spent <= b.monthly_limit,
      };
    });
  }, [budgets, monthExpenses]);

  const handleSyncQueue = async () => {
    const draft = await syncOfflineQueue();
    if (draft) {
      router.push('/expense/review');
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-950">
      <ScrollView
        contentContainerClassName="px-5 pt-4 pb-10 max-w-4xl w-full self-center"
        refreshControl={
          <RefreshControl refreshing={loadingData} onRefresh={refreshWorkspaceData} />
        }
      >
        {/* Header */}
        <View className="flex-row items-center justify-between mb-4">
          <View>
            <Text className="text-2xl font-bold text-slate-900 dark:text-white">
              Klip
            </Text>
            <Text className="text-xs text-slate-500 dark:text-slate-400">
              {activeHousehold ? `${activeHousehold.name} Household` : 'Personal Space'}
            </Text>
          </View>
          <TouchableOpacity
            onPress={toggleTheme}
            className="w-10 h-10 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 items-center justify-center"
          >
            {colorScheme === 'dark' ? (
              <Sun size={18} color="#fbbf24" />
            ) : (
              <Moon size={18} color="#475569" />
            )}
          </TouchableOpacity>
        </View>

        <WorkspaceSwitcher />

        {/* Pending offline queue banner */}
        {queuedJobs.length > 0 && (
          <View className="mt-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-4 flex-row items-center justify-between gap-3">
            <View className="flex-row items-center gap-2.5 flex-1">
              <CloudUpload size={20} color="#d97706" />
              <View className="flex-1">
                <Text className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                  {queuedJobs.length} receipt{queuedJobs.length > 1 ? 's' : ''} queued offline
                </Text>
                <Text className="text-xs text-amber-700 dark:text-amber-300">
                  {isOnline
                    ? 'Back online — tap Sync to scan & review.'
                    : 'Will scan automatically once connected.'}
                </Text>
              </View>
            </View>
            {isOnline && (
              <TouchableOpacity
                onPress={handleSyncQueue}
                className="rounded-xl bg-amber-600 px-3.5 py-2"
              >
                <Text className="text-xs font-semibold text-white">Sync Now</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Monthly Spend Hero Card */}
        <View className="mt-4 rounded-3xl bg-emerald-600 p-6 shadow-sm">
          <Text className="text-xs font-semibold uppercase tracking-wider text-emerald-100">
            Spent This Month ({currentMonth})
          </Text>
          <Text className="text-4xl font-bold text-white mt-1">
            {formatCurrency(monthTotal, activeCurrency)}
          </Text>
          <Text className="text-xs text-emerald-100 mt-1">
            {monthExpenses.length} expense{monthExpenses.length === 1 ? '' : 's'} · Receipt
            images auto-delete after 30 days
          </Text>

          <View className="flex-row gap-3 mt-5">
            <TouchableOpacity
              onPress={() => router.push('/(tabs)/scan')}
              className="flex-1 flex-row items-center justify-center gap-2 rounded-xl bg-white py-3"
            >
              <Camera size={16} color="#059669" />
              <Text className="text-sm font-bold text-emerald-700">Scan Receipt</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => router.push('/expense/new')}
              className="flex-1 flex-row items-center justify-center gap-2 rounded-xl bg-emerald-700 py-3"
            >
              <Plus size={16} color="#ffffff" />
              <Text className="text-sm font-semibold text-white">Manual Entry</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Budget Progress & Alerts */}
        {budgetStatuses.length > 0 && (
          <View className="mt-6">
            <Text className="text-base font-bold text-slate-900 dark:text-white mb-3">
              Monthly Budgets
            </Text>
            <View className="gap-3">
              {budgetStatuses.map(({ budget, spent, pct, isOver, isNear }) => (
                <View
                  key={budget.id}
                  className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4"
                >
                  <View className="flex-row items-center justify-between mb-2">
                    <View className="flex-row items-center gap-2">
                      <Text className="text-sm font-semibold text-slate-900 dark:text-white">
                        {budget.category?.name ?? 'Category'}
                      </Text>
                      {(isOver || isNear) && (
                        <AlertTriangle
                          size={14}
                          color={isOver ? '#dc2626' : '#d97706'}
                        />
                      )}
                    </View>
                    <Text className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {formatCurrency(spent, budget.currency)} /{' '}
                      {formatCurrency(budget.monthly_limit, budget.currency)} ({pct}%)
                    </Text>
                  </View>
                  <View className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <View
                      className={`h-full rounded-full ${
                        isOver
                          ? 'bg-red-500'
                          : isNear
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                      }`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Recent Expenses */}
        <View className="mt-6">
          <View className="flex-row items-center justify-between mb-3">
            <Text className="text-base font-bold text-slate-900 dark:text-white">
              Recent Expenses
            </Text>
            <TouchableOpacity onPress={() => router.push('/(tabs)/expenses')}>
              <Text className="text-xs font-semibold text-emerald-600">See all</Text>
            </TouchableOpacity>
          </View>

          {expenses.length === 0 ? (
            <View className="rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 p-8 items-center">
              <Text className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                No expenses yet
              </Text>
              <Text className="text-xs text-slate-500 dark:text-slate-400 text-center mt-1">
                Scan your first receipt or add a manual expense to start tracking.
              </Text>
            </View>
          ) : (
            expenses.slice(0, 8).map((exp) => (
              <ExpenseCard
                key={exp.id}
                expense={exp}
                onPress={() => router.push(`/expense/${exp.id}`)}
              />
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
