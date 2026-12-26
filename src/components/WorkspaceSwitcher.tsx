import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { Home, User, WifiOff } from 'lucide-react-native';
import { useWorkspace } from '@/context/WorkspaceContext';

export function WorkspaceSwitcher() {
  const { households, activeHouseholdId, setActiveHouseholdId, isOnline } = useWorkspace();

  return (
    <View className="flex-row items-center justify-between gap-2">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="flex-row items-center gap-2 py-1"
      >
        <TouchableOpacity
          onPress={() => setActiveHouseholdId(null)}
          className={`flex-row items-center gap-1.5 rounded-full px-3.5 py-2 border ${
            activeHouseholdId === null
              ? 'bg-emerald-600 border-emerald-600'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
          }`}
        >
          <User size={14} color={activeHouseholdId === null ? '#ffffff' : '#64748b'} />
          <Text
            className={`text-sm font-semibold ${
              activeHouseholdId === null
                ? 'text-white'
                : 'text-slate-700 dark:text-slate-200'
            }`}
          >
            Personal
          </Text>
        </TouchableOpacity>

        {households.map((hh) => {
          const active = activeHouseholdId === hh.id;
          return (
            <TouchableOpacity
              key={hh.id}
              onPress={() => setActiveHouseholdId(hh.id)}
              className={`flex-row items-center gap-1.5 rounded-full px-3.5 py-2 border ${
                active
                  ? 'bg-emerald-600 border-emerald-600'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
              }`}
            >
              <Home size={14} color={active ? '#ffffff' : '#64748b'} />
              <Text
                className={`text-sm font-semibold ${
                  active ? 'text-white' : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                {hh.name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {!isOnline && (
        <View className="flex-row items-center gap-1 rounded-full bg-amber-100 dark:bg-amber-900/40 px-2.5 py-1">
          <WifiOff size={12} color="#d97706" />
          <Text className="text-xs font-medium text-amber-800 dark:text-amber-300">
            Offline
          </Text>
        </View>
      )}
    </View>
  );
}
