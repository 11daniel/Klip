import React, { useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Rect, Text as SvgText } from 'react-native-svg';
import { useWorkspace } from '@/context/WorkspaceContext';
import { WorkspaceSwitcher } from '@/components/WorkspaceSwitcher';
import { formatCurrency } from '@/domain/currency';

export default function AnalyticsScreen() {
  const { expenses, members, activeHouseholdId, activeCurrency } = useWorkspace();

  // Category breakdown
  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, { name: string; color: string; total: number }>();
    for (const exp of expenses) {
      const key = exp.category?.id ?? 'uncategorized';
      const entry = map.get(key) ?? {
        name: exp.category?.name ?? 'Uncategorized',
        color: exp.category?.color ?? '#64748b',
        total: 0,
      };
      entry.total += Number(exp.converted_total || 0);
      map.set(key, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [expenses]);

  const grandTotal = useMemo(
    () => categoryBreakdown.reduce((s, c) => s + c.total, 0),
    [categoryBreakdown]
  );

  // Last 6 months trend
  const monthlyTrend = useMemo(() => {
    const months: Array<{ key: string; label: string; total: number }> = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const key = d.toISOString().slice(0, 7);
      const label = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
      const total = expenses
        .filter((e) => e.transaction_date.startsWith(key))
        .reduce((s, e) => s + Number(e.converted_total || 0), 0);
      months.push({ key, label, total });
    }
    return months;
  }, [expenses]);

  const maxMonthly = Math.max(1, ...monthlyTrend.map((m) => m.total));

  // Member contribution breakdown (Household workspace)
  const memberBreakdown = useMemo(() => {
    if (!activeHouseholdId) return [];
    const nameMap = new Map(
      members.map((m) => [m.user_id, m.profile?.display_name || 'Member'])
    );
    const totals = new Map<string, number>();
    for (const exp of expenses) {
      totals.set(
        exp.paid_by_user_id,
        (totals.get(exp.paid_by_user_id) ?? 0) + Number(exp.converted_total || 0)
      );
    }
    return Array.from(totals.entries())
      .map(([uid, total]) => ({
        userId: uid,
        name: nameMap.get(uid) ?? 'Member',
        total,
      }))
      .sort((a, b) => b.total - a.total);
  }, [expenses, members, activeHouseholdId]);

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-950">
      <ScrollView contentContainerClassName="px-5 pt-4 pb-10 max-w-4xl w-full self-center">
        <Text className="text-2xl font-bold text-slate-900 dark:text-white mb-3">
          Analytics
        </Text>

        <WorkspaceSwitcher />

        {/* 6-Month Bar Chart */}
        <View className="mt-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <Text className="text-base font-bold text-slate-900 dark:text-white mb-1">
            6-Month Spending Trend
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Total tracked: {formatCurrency(grandTotal, activeCurrency)}
          </Text>

          <Svg width="100%" height={170} viewBox="0 0 360 170">
            {monthlyTrend.map((m, idx) => {
              const barHeight = Math.max(6, (m.total / maxMonthly) * 115);
              const x = 14 + idx * 58;
              const y = 135 - barHeight;
              return (
                <React.Fragment key={m.key}>
                  <Rect
                    x={x}
                    y={y}
                    width={36}
                    height={barHeight}
                    rx={8}
                    fill="#10b981"
                  />
                  <SvgText
                    x={x + 18}
                    y={156}
                    fontSize={11}
                    fill="#64748b"
                    textAnchor="middle"
                  >
                    {m.label}
                  </SvgText>
                </React.Fragment>
              );
            })}
          </Svg>
        </View>

        {/* Spending by Category */}
        <View className="mt-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <Text className="text-base font-bold text-slate-900 dark:text-white mb-4">
            Spending by Category
          </Text>
          {categoryBreakdown.length === 0 ? (
            <Text className="text-xs text-slate-500 dark:text-slate-400">
              No expenses recorded yet.
            </Text>
          ) : (
            <View className="gap-3.5">
              {categoryBreakdown.map((cat) => {
                const pct = grandTotal > 0 ? Math.round((cat.total / grandTotal) * 100) : 0;
                return (
                  <View key={cat.name}>
                    <View className="flex-row justify-between mb-1">
                      <Text className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                        {cat.name}
                      </Text>
                      <Text className="text-sm font-bold text-slate-900 dark:text-white">
                        {formatCurrency(cat.total, activeCurrency)} ({pct}%)
                      </Text>
                    </View>
                    <View className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <View
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, backgroundColor: cat.color }}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Member Contributions (Household) */}
        {activeHouseholdId && memberBreakdown.length > 0 && (
          <View className="mt-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
            <Text className="text-base font-bold text-slate-900 dark:text-white mb-4">
              Paid by Household Member
            </Text>
            <View className="gap-3">
              {memberBreakdown.map((m) => (
                <View
                  key={m.userId}
                  className="flex-row items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800"
                >
                  <Text className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    {m.name}
                  </Text>
                  <Text className="text-sm font-bold text-emerald-600">
                    {formatCurrency(m.total, activeCurrency)}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
