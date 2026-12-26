import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { useColorScheme } from 'nativewind';
import { supabase } from '@/lib/supabase';
import { useAuth } from './AuthContext';
import {
  Budget,
  Category,
  Expense,
  Household,
  HouseholdMember,
  HouseholdRole,
  RecurringRule,
  ScanReceiptResponse,
  Settlement,
} from '@/types/database';
import { offlineReceiptQueue, QueuedReceiptJob } from '@/services/offlineQueue';
import { scanReceiptImages, uploadReceiptDraftPages } from '@/services/receiptService';

export interface ActiveScanDraft {
  response: ScanReceiptResponse;
  localPreviewUris: string[];
  householdId: string | null;
}

interface WorkspaceContextValue {
  households: Household[];
  activeHouseholdId: string | null; // null = Personal workspace
  activeHousehold: Household | null;
  activeCurrency: string;
  members: HouseholdMember[];
  myRole: HouseholdRole | null;
  isAdmin: boolean;
  categories: Category[];
  expenses: Expense[];
  budgets: Budget[];
  settlements: Settlement[];
  recurringRules: RecurringRule[];
  queuedJobs: QueuedReceiptJob[];
  isOnline: boolean;
  loadingData: boolean;
  activeScanDraft: ActiveScanDraft | null;
  setActiveHouseholdId: (id: string | null) => void;
  setActiveScanDraft: (draft: ActiveScanDraft | null) => void;
  refreshWorkspaceData: () => Promise<void>;
  refreshOfflineQueue: () => Promise<void>;
  syncOfflineQueue: () => Promise<ActiveScanDraft | null>;
  toggleTheme: () => void;
  colorScheme: 'light' | 'dark' | undefined;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { user, profile, isConfigured } = useAuth();
  const { colorScheme, setColorScheme } = useColorScheme();

  const [households, setHouseholds] = useState<Household[]>([]);
  const [activeHouseholdId, setActiveHouseholdId] = useState<string | null>(null);
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [recurringRules, setRecurringRules] = useState<RecurringRule[]>([]);
  const [queuedJobs, setQueuedJobs] = useState<QueuedReceiptJob[]>([]);
  const [isOnline, setIsOnline] = useState(true);
  const [loadingData, setLoadingData] = useState(false);
  const [activeScanDraft, setActiveScanDraft] = useState<ActiveScanDraft | null>(null);

  const activeHousehold = households.find((h) => h.id === activeHouseholdId) ?? null;
  const activeCurrency =
    activeHousehold?.default_currency ?? profile?.default_currency ?? 'PHP';

  const myRole: HouseholdRole | null = activeHouseholdId
    ? members.find((m) => m.user_id === user?.id)?.role ?? null
    : 'admin';
  const isAdmin = !activeHouseholdId || myRole === 'admin';

  const refreshOfflineQueue = useCallback(async () => {
    const jobs = await offlineReceiptQueue.list();
    setQueuedJobs(jobs);
  }, []);

  const syncOfflineQueue = useCallback(async (): Promise<ActiveScanDraft | null> => {
    if (!user || !isOnline) return null;
    const { succeeded } = await offlineReceiptQueue.processAll(async (job) => {
      const uploaded = await uploadReceiptDraftPages({
        userId: user.id,
        householdId: job.householdId,
        imageUris: job.imageUris,
      });
      const response = await scanReceiptImages({
        receiptImageIds: uploaded.map((u) => u.id),
        householdId: job.householdId,
        workspaceCurrency: job.workspaceCurrency,
      });
      return {
        response,
        localPreviewUris: job.imageUris,
        householdId: job.householdId,
      } satisfies ActiveScanDraft;
    });

    await refreshOfflineQueue();
    if (succeeded.length > 0) {
      const latest = succeeded[0].result;
      setActiveScanDraft(latest);
      return latest;
    }
    return null;
  }, [user, isOnline, refreshOfflineQueue]);

  useEffect(() => {
    refreshOfflineQueue();
    const unsub = NetInfo.addEventListener((state) => {
      setIsOnline(Boolean(state.isConnected));
    });
    return () => unsub();
  }, [refreshOfflineQueue]);

  const refreshWorkspaceData = useCallback(async () => {
    if (!user || !isConfigured) return;
    setLoadingData(true);
    try {
      const [{ data: hhRows }, { data: catRows }] = await Promise.all([
        supabase.from('households').select('*').order('created_at', { ascending: true }),
        supabase.from('categories').select('*').order('name', { ascending: true }),
      ]);

      setHouseholds((hhRows as Household[]) ?? []);
      setCategories((catRows as Category[]) ?? []);

      // Expenses with category, line_items, splits, receipt_images
      let expQuery = supabase
        .from('expenses')
        .select(
          '*, category:categories(*), line_items:expense_line_items(*), splits:expense_splits(*), receipt_images(*)'
        )
        .order('transaction_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(200);

      let budQuery = supabase.from('budgets').select('*, category:categories(*)');
      let recQuery = supabase.from('recurring_rules').select('*').order('next_run_date');

      if (activeHouseholdId) {
        expQuery = expQuery.eq('household_id', activeHouseholdId);
        budQuery = budQuery.eq('household_id', activeHouseholdId);
        recQuery = recQuery.eq('household_id', activeHouseholdId);

        const [{ data: memRows }, { data: settleRows }] = await Promise.all([
          supabase
            .from('household_members')
            .select('*, profile:profiles(id, display_name, avatar_url)')
            .eq('household_id', activeHouseholdId),
          supabase
            .from('settlements')
            .select('*')
            .eq('household_id', activeHouseholdId)
            .order('settled_at', { ascending: false }),
        ]);

        setMembers((memRows as HouseholdMember[]) ?? []);
        setSettlements((settleRows as Settlement[]) ?? []);
      } else {
        expQuery = expQuery.is('household_id', null).eq('user_id', user.id);
        budQuery = budQuery.is('household_id', null).eq('user_id', user.id);
        recQuery = recQuery.is('household_id', null).eq('user_id', user.id);
        setMembers([]);
        setSettlements([]);
      }

      const [{ data: expRows }, { data: budRows }, { data: recRows }] = await Promise.all([
        expQuery,
        budQuery,
        recQuery,
      ]);

      setExpenses((expRows as Expense[]) ?? []);
      setBudgets((budRows as Budget[]) ?? []);
      setRecurringRules((recRows as RecurringRule[]) ?? []);
    } finally {
      setLoadingData(false);
    }
  }, [user, isConfigured, activeHouseholdId]);

  useEffect(() => {
    refreshWorkspaceData();
  }, [refreshWorkspaceData]);

  const toggleTheme = () => {
    setColorScheme(colorScheme === 'dark' ? 'light' : 'dark');
  };

  return (
    <WorkspaceContext.Provider
      value={{
        households,
        activeHouseholdId,
        activeHousehold,
        activeCurrency,
        members,
        myRole,
        isAdmin,
        categories,
        expenses,
        budgets,
        settlements,
        recurringRules,
        queuedJobs,
        isOnline,
        loadingData,
        activeScanDraft,
        setActiveHouseholdId,
        setActiveScanDraft,
        refreshWorkspaceData,
        refreshOfflineQueue,
        syncOfflineQueue,
        toggleTheme,
        colorScheme,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}
