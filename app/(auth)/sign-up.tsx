import React, { useState } from 'react';
import {
  ActivityIndicator,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Link, useRouter } from 'expo-router';
import { useAuth } from '@/context/AuthContext';

export default function SignUpScreen() {
  const { signUpWithEmail } = useAuth();
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSignUp = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await signUpWithEmail(email.trim(), password, displayName.trim() || 'User');
      router.replace('/(tabs)');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-up failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View className="flex-1 items-center justify-center bg-slate-50 dark:bg-slate-950 px-6">
      <View className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-7">
        <Text className="text-2xl font-bold text-slate-900 dark:text-white mb-1">
          Create your Klip account
        </Text>
        <Text className="text-sm text-slate-500 dark:text-slate-400 mb-5">
          Track personal expenses and share budgets with your household.
        </Text>

        {error && (
          <View className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 p-3 mb-4">
            <Text className="text-xs text-red-700 dark:text-red-300">{error}</Text>
          </View>
        )}

        <Text className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
          Display Name
        </Text>
        <TextInput
          value={displayName}
          onChangeText={setDisplayName}
          placeholder="Daniel"
          placeholderTextColor="#94a3b8"
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-3 text-slate-900 dark:text-white mb-3"
        />

        <Text className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
          Email
        </Text>
        <TextInput
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
          placeholder="you@example.com"
          placeholderTextColor="#94a3b8"
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-3 text-slate-900 dark:text-white mb-3"
        />

        <Text className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
          Password
        </Text>
        <TextInput
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          placeholder="Min 6 characters"
          placeholderTextColor="#94a3b8"
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-3 text-slate-900 dark:text-white mb-5"
        />

        <TouchableOpacity
          onPress={handleSignUp}
          disabled={submitting}
          className="rounded-xl bg-emerald-600 py-3.5 items-center"
        >
          {submitting ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text className="text-white font-semibold text-base">Create Account</Text>
          )}
        </TouchableOpacity>

        <View className="flex-row justify-center mt-4">
          <Text className="text-sm text-slate-500 dark:text-slate-400">
            Already have an account?{' '}
          </Text>
          <Link href="/(auth)/sign-in" className="text-sm font-semibold text-emerald-600">
            Sign in
          </Link>
        </View>
      </View>
    </View>
  );
}
