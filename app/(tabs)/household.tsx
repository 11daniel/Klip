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
import {
  ArrowRight,
  CheckCircle2,
  LogOut,
  Plus,
  Repeat,
  Shield,
  Users,
} from 'lucide-react-native';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { WorkspaceSwitcher } from '@/components/WorkspaceSwitcher';
import {
  computeHouseholdBalances,
  simplifyDebts,
} from '@/domain/splitting';
import { formatCurrency, SUPPORTED_CURRENCIES } from '@/domain/currency';

export default function HouseholdScreen() {
  const { user, profile, signOut, refreshProfile } = useAuth();
  const {
    activeHousehold,
    activeHouseholdId,
    activeCurrency,
    members,
    isAdmin,
    categories,
    expenses,
    settlements,
    recurringRules,
    refreshWorkspaceData,
    setActiveHouseholdId,
  } = useWorkspace();

  const [newHouseholdName, setNewHouseholdName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [budgetCatId, setBudgetCatId] = useState<string>('');
  const [budgetLimit, setBudgetLimit] = useState('');
  const [recMerchant, setRecMerchant] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recFreq, setRecFreq] = useState<'weekly' | 'monthly' | 'yearly'>('monthly');

  const memberName = (uid: string) =>
    members.find((m) => m.user_id === uid)?.profile?.display_name ?? 'Member';

  const balances = useMemo(() => {
    if (!activeHouseholdId) return {};
    return computeHouseholdBalances(
      expenses.map((e) => ({
        paidByUserId: e.paid_by_user_id,
        convertedTotal: Number(e.converted_total || 0),
        splits: (e.splits ?? []).map((s) => ({
          userId: s.user_id,
          owedAmountWorkspace: Number(s.owed_amount_workspace || 0),
        })),
      })),
      settlements.map((s) => ({
        fromUserId: s.from_user_id,
        toUserId: s.to_user_id,
        amount: Number(s.amount || 0),
      }))
    );
  }, [activeHouseholdId, expenses, settlements]);

  const transfers = useMemo(() => simplifyDebts(balances), [balances]);

  const handleCreateHousehold = async () => {
    if (!user || !newHouseholdName.trim()) return;
    const { data, error } = await supabase
      .from('households')
      .insert({
        name: newHouseholdName.trim(),
        default_currency: profile?.default_currency ?? 'PHP',
        created_by: user.id,
      })
      .select('id')
      .single();

    if (error) {
      Alert.alert('Error', error.message);
      return;
    }
    setNewHouseholdName('');
    await refreshWorkspaceData();
    if (data?.id) setActiveHouseholdId(data.id);
  };

  const handleJoinHousehold = async () => {
    if (!inviteCode.trim()) return;
    const { data, error } = await supabase.rpc('join_household_by_code', {
      p_invite_code: inviteCode.trim(),
    });
    if (error) {
      Alert.alert('Could not join', error.message);
      return;
    }
    setInviteCode('');
    await refreshWorkspaceData();
    if (typeof data === 'string') setActiveHouseholdId(data);
  };

  const handleSettleTransfer = async (fromUserId: string, toUserId: string, amount: number) => {
    if (!user || !activeHouseholdId) return;
    const { error } = await supabase.from('settlements').insert({
      household_id: activeHouseholdId,
      from_user_id: fromUserId,
      to_user_id: toUserId,
      amount,
      currency: activeCurrency,
      created_by: user.id,
    });
    if (error) {
      Alert.alert('Error', error.message);
      return;
    }
    await refreshWorkspaceData();
  };

  const handleSaveBudget = async () => {
    if (!user || !budgetCatId || !Number(budgetLimit)) return;
    const { error } = await supabase.from('budgets').upsert(
      {
        user_id: user.id,
        household_id: activeHouseholdId,
        category_id: budgetCatId,
        monthly_limit: Number(budgetLimit),
        currency: activeCurrency,
      },
      { onConflict: activeHouseholdId ? 'household_id,category_id' : 'user_id,category_id' }
    );
    if (error) {
      Alert.alert('Budget Error', error.message);
      return;
    }
    setBudgetLimit('');
    await refreshWorkspaceData();
  };

  const handleAddRecurring = async () => {
    if (!user || !recMerchant.trim() || !Number(recAmount)) return;
    const { error } = await supabase.from('recurring_rules').insert({
      user_id: user.id,
      household_id: activeHouseholdId,
      paid_by_user_id: user.id,
      merchant_name: recMerchant.trim(),
      amount: Number(recAmount),
      currency: activeCurrency,
      frequency: recFreq,
      next_run_date: new Date().toISOString().slice(0, 10),
      split_type: activeHouseholdId ? 'equal' : 'none',
    });
    if (error) {
      Alert.alert('Recurring Error', error.message);
      return;
    }
    setRecMerchant('');
    setRecAmount('');
    await refreshWorkspaceData();
  };

  const handleCurrencyChange = async (code: string) => {
    if (!user) return;
    if (activeHouseholdId) {
      if (!isAdmin) return;
      await supabase
        .from('households')
        .update({ default_currency: code })
        .eq('id', activeHouseholdId);
      await refreshWorkspaceData();
    } else {
      await supabase.from('profiles').update({ default_currency: code }).eq('id', user.id);
      await refreshProfile();
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-950">
      <ScrollView contentContainerClassName="px-5 pt-4 pb-12 max-w-4xl w-full self-center gap-5">
        <View className="flex-row items-center justify-between">
          <Text className="text-2xl font-bold text-slate-900 dark:text-white">
            Household & Settings
          </Text>
          <TouchableOpacity
            onPress={signOut}
            className="flex-row items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2"
          >
            <LogOut size={14} color="#ef4444" />
            <Text className="text-xs font-semibold text-red-600">Sign Out</Text>
          </TouchableOpacity>
        </View>

        <WorkspaceSwitcher />

        {/* Active Household Info & Who Owes Whom */}
        {activeHousehold && (
          <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 gap-4">
            <View className="flex-row items-center justify-between">
              <View>
                <Text className="text-lg font-bold text-slate-900 dark:text-white">
                  {activeHousehold.name}
                </Text>
                <Text className="text-xs text-slate-500 dark:text-slate-400">
                  Invite Code:{' '}
                  <Text className="font-bold text-emerald-600">
                    {activeHousehold.invite_code}
                  </Text>
                </Text>
              </View>
              <View className="flex-row items-center gap-1 rounded-full bg-slate-100 dark:bg-slate-800 px-3 py-1">
                <Shield size={12} color="#10b981" />
                <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {isAdmin ? 'Admin' : 'Member'}
                </Text>
              </View>
            </View>

            {/* Members */}
            <View>
              <Text className="text-xs font-semibold uppercase text-slate-400 mb-2">
                Members ({members.length})
              </Text>
              {members.map((m) => (
                <View
                  key={m.user_id}
                  className="flex-row items-center justify-between py-1.5"
                >
                  <Text className="text-sm text-slate-800 dark:text-slate-200">
                    {m.profile?.display_name || 'Member'}
                  </Text>
                  <Text className="text-xs font-semibold capitalize text-slate-500">
                    {m.role}
                  </Text>
                </View>
              ))}
            </View>

            {/* Who Owes Whom */}
            <View className="pt-3 border-t border-slate-100 dark:border-slate-800">
              <Text className="text-sm font-bold text-slate-900 dark:text-white mb-2">
                Who Owes Whom
              </Text>
              {transfers.length === 0 ? (
                <View className="flex-row items-center gap-2 py-2">
                  <CheckCircle2 size={16} color="#10b981" />
                  <Text className="text-xs text-slate-500 dark:text-slate-400">
                    Everyone is all settled up!
                  </Text>
                </View>
              ) : (
                <View className="gap-2.5">
                  {transfers.map((t, idx) => (
                    <View
                      key={`${t.fromUserId}-${t.toUserId}-${idx}`}
                      className="flex-row items-center justify-between rounded-2xl bg-slate-50 dark:bg-slate-800/70 p-3"
                    >
                      <View className="flex-row items-center gap-1.5 flex-1">
                        <Text className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                          {memberName(t.fromUserId)}
                        </Text>
                        <ArrowRight size={14} color="#64748b" />
                        <Text className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                          {memberName(t.toUserId)}
                        </Text>
                      </View>
                      <View className="flex-row items-center gap-2">
                        <Text className="text-sm font-bold text-emerald-600">
                          {formatCurrency(t.amount, activeCurrency)}
                        </Text>
                        <TouchableOpacity
                          onPress={() =>
                            handleSettleTransfer(t.fromUserId, t.toUserId, t.amount)
                          }
                          className="rounded-lg bg-emerald-600 px-2.5 py-1.5"
                        >
                          <Text className="text-xs font-semibold text-white">Settle</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </View>
        )}

        {/* Create / Join Household */}
        <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 gap-4">
          <View className="flex-row items-center gap-2">
            <Users size={18} color="#10b981" />
            <Text className="text-base font-bold text-slate-900 dark:text-white">
              Create or Join a Household
            </Text>
          </View>

          <View className="flex-row gap-2">
            <TextInput
              value={newHouseholdName}
              onChangeText={setNewHouseholdName}
              placeholder="New household name (e.g. Home)"
              placeholderTextColor="#94a3b8"
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
            />
            <TouchableOpacity
              onPress={handleCreateHousehold}
              className="rounded-xl bg-emerald-600 px-4 justify-center"
            >
              <Text className="text-xs font-bold text-white">Create</Text>
            </TouchableOpacity>
          </View>

          <View className="flex-row gap-2">
            <TextInput
              value={inviteCode}
              onChangeText={setInviteCode}
              autoCapitalize="characters"
              placeholder="Enter 8-char invite code"
              placeholderTextColor="#94a3b8"
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
            />
            <TouchableOpacity
              onPress={handleJoinHousehold}
              className="rounded-xl bg-slate-900 dark:bg-slate-700 px-4 justify-center"
            >
              <Text className="text-xs font-bold text-white">Join</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Monthly Budget Editor */}
        {isAdmin && (
          <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 gap-3">
            <Text className="text-base font-bold text-slate-900 dark:text-white">
              Set Monthly Category Budget ({activeCurrency})
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="flex-row gap-2 py-1"
            >
              {categories.map((cat) => (
                <TouchableOpacity
                  key={cat.id}
                  onPress={() => setBudgetCatId(cat.id)}
                  className={`rounded-full px-3 py-1.5 border ${
                    budgetCatId === cat.id
                      ? 'bg-emerald-600 border-emerald-600'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold ${
                      budgetCatId === cat.id
                        ? 'text-white'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {cat.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View className="flex-row gap-2">
              <TextInput
                value={budgetLimit}
                onChangeText={setBudgetLimit}
                keyboardType="decimal-pad"
                placeholder="Monthly limit (e.g. 15000)"
                placeholderTextColor="#94a3b8"
                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              />
              <TouchableOpacity
                onPress={handleSaveBudget}
                className="rounded-xl bg-emerald-600 px-4 justify-center"
              >
                <Text className="text-xs font-bold text-white">Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Recurring Expenses */}
        <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 gap-3">
          <View className="flex-row items-center gap-2">
            <Repeat size={16} color="#10b981" />
            <Text className="text-base font-bold text-slate-900 dark:text-white">
              Recurring Expenses ({recurringRules.length})
            </Text>
          </View>

          {recurringRules.map((rule) => (
            <View
              key={rule.id}
              className="flex-row items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800"
            >
              <View>
                <Text className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  {rule.merchant_name}
                </Text>
                <Text className="text-xs text-slate-500">
                  {rule.frequency} · Next: {rule.next_run_date}
                </Text>
              </View>
              <Text className="text-sm font-bold text-slate-900 dark:text-white">
                {formatCurrency(rule.amount, rule.currency)}
              </Text>
            </View>
          ))}

          <View className="flex-row gap-2 mt-1">
            <TextInput
              value={recMerchant}
              onChangeText={setRecMerchant}
              placeholder="Rent / Internet / Netflix"
              placeholderTextColor="#94a3b8"
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
            />
            <TextInput
              value={recAmount}
              onChangeText={setRecAmount}
              keyboardType="decimal-pad"
              placeholder="Amount"
              placeholderTextColor="#94a3b8"
              className="w-24 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
            />
          </View>
          <View className="flex-row items-center justify-between">
            <View className="flex-row gap-2">
              {(['weekly', 'monthly', 'yearly'] as const).map((freq) => (
                <TouchableOpacity
                  key={freq}
                  onPress={() => setRecFreq(freq)}
                  className={`rounded-lg px-2.5 py-1.5 border ${
                    recFreq === freq
                      ? 'bg-emerald-600 border-emerald-600'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold capitalize ${
                      recFreq === freq
                        ? 'text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {freq}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity
              onPress={handleAddRecurring}
              className="flex-row items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2"
            >
              <Plus size={14} color="#ffffff" />
              <Text className="text-xs font-bold text-white">Add Rule</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Workspace Default Currency */}
        <View className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 gap-3">
          <Text className="text-base font-bold text-slate-900 dark:text-white">
            Default Workspace Currency ({activeCurrency})
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400">
            Foreign receipts preserve their original amount and auto-convert into {activeCurrency}.
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="flex-row gap-2 py-1"
          >
            {SUPPORTED_CURRENCIES.map((cur) => (
              <TouchableOpacity
                key={cur.code}
                onPress={() => handleCurrencyChange(cur.code)}
                className={`rounded-xl px-3.5 py-2 border ${
                  activeCurrency === cur.code
                    ? 'bg-emerald-600 border-emerald-600'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <Text
                  className={`text-xs font-bold ${
                    activeCurrency === cur.code
                      ? 'text-white'
                      : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {cur.symbol} {cur.code}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
