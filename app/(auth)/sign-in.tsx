import React, { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Link } from 'expo-router';
import { Receipt } from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';

export default function SignInScreen() {
  const { signInWithEmail, signInWithGoogle, signInWithApple, isConfigured } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleEmailSignIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await signInWithEmail(email.trim(), password);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View className="flex-1 items-center justify-center bg-slate-50 dark:bg-slate-950 px-6">
      <View className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-7 shadow-sm">
        <View className="items-center mb-6">
          <View className="w-14 h-14 rounded-2xl bg-emerald-600 items-center justify-center mb-3">
            <Receipt size={28} color="#ffffff" />
          </View>
          <Text className="text-2xl font-bold text-slate-900 dark:text-white">
            Welcome to Klip
          </Text>
          <Text className="text-sm text-slate-500 dark:text-slate-400 mt-1 text-center">
            Scan receipts accurately. Keep data forever; images auto-delete after 30 days.
          </Text>
        </View>

        {!isConfigured && (
          <View className="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 p-3 mb-4">
            <Text className="text-xs text-amber-800 dark:text-amber-300">
              Supabase environment variables are not configured yet. Copy .env.example to .env
              with your Supabase URL and anon key to enable live sign-in.
            </Text>
          </View>
        )}

        {error && (
          <View className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 p-3 mb-4">
            <Text className="text-xs text-red-700 dark:text-red-300">{error}</Text>
          </View>
        )}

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
          placeholder="••••••••"
          placeholderTextColor="#94a3b8"
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-3 text-slate-900 dark:text-white mb-5"
        />

        <TouchableOpacity
          onPress={handleEmailSignIn}
          disabled={submitting}
          className="rounded-xl bg-emerald-600 py-3.5 items-center mb-3"
        >
          {submitting ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text className="text-white font-semibold text-base">Sign In</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => signInWithGoogle().catch((e) => setError(e.message))}
          className="rounded-xl border border-slate-200 dark:border-slate-700 py-3 items-center mb-2.5"
        >
          <Text className="text-slate-800 dark:text-slate-100 font-semibold text-sm">
            Continue with Google
          </Text>
        </TouchableOpacity>

        {Platform.OS === 'ios' && (
          <TouchableOpacity
            onPress={() => signInWithApple().catch((e) => setError(e.message))}
            className="rounded-xl bg-slate-900 dark:bg-white py-3 items-center mb-2.5"
          >
            <Text className="text-white dark:text-slate-900 font-semibold text-sm">
              Continue with Apple
            </Text>
          </TouchableOpacity>
        )}

        <View className="flex-row justify-center mt-4">
          <Text className="text-sm text-slate-500 dark:text-slate-400">
            New to Klip?{' '}
          </Text>
          <Link href="/(auth)/sign-up" className="text-sm font-semibold text-emerald-600">
            Create an account
          </Link>
        </View>
      </View>
    </View>
  );
}
