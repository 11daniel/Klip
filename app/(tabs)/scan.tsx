import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import {
  Camera,
  CloudOff,
  ImagePlus,
  Sparkles,
  Trash2,
} from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { WorkspaceSwitcher } from '@/components/WorkspaceSwitcher';
import { offlineReceiptQueue } from '@/services/offlineQueue';
import {
  scanReceiptImages,
  uploadReceiptDraftPages,
} from '@/services/receiptService';

export default function ScanScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const {
    activeHouseholdId,
    activeCurrency,
    isOnline,
    setActiveScanDraft,
    refreshOfflineQueue,
  } = useWorkspace();

  const [pages, setPages] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const captureFromCamera = async () => {
    setErrorMessage(null);
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      setErrorMessage('Please allow camera access to scan receipts.');
      Alert.alert('Camera Permission', 'Please allow camera access to scan receipts.');
      return;
    }
    const res = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.9,
    });
    if (!res.canceled && res.assets.length > 0) {
      setPages((prev) => [...prev, ...res.assets.map((a) => a.uri)]);
    }
  };

  const pickFromLibrary = async () => {
    setErrorMessage(null);
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      quality: 0.9,
    });
    if (!res.canceled && res.assets.length > 0) {
      setPages((prev) => [...prev, ...res.assets.map((a) => a.uri)]);
    }
  };

  const removePage = (idx: number) => {
    setPages((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleExtract = async () => {
    if (pages.length === 0 || scanning) return;
    setErrorMessage(null);

    // Offline capture queue fallback
    if (!isOnline) {
      await offlineReceiptQueue.enqueue({
        householdId: activeHouseholdId,
        workspaceCurrency: activeCurrency,
        imageUris: pages,
      });
      await refreshOfflineQueue();
      setPages([]);
      Alert.alert(
        'Saved to Offline Queue',
        'Your receipt photos are queued locally and will be scanned as soon as you reconnect.'
      );
      router.push('/(tabs)');
      return;
    }

    if (!user) {
      const msg = 'Please sign in to scan and save receipts.';
      setErrorMessage(msg);
      Alert.alert('Sign In Required', msg);
      return;
    }

    setScanning(true);
    try {
      setStatusText(`Uploading ${pages.length} page${pages.length > 1 ? 's' : ''}...`);
      const uploaded = await uploadReceiptDraftPages({
        userId: user.id,
        householdId: activeHouseholdId,
        imageUris: pages,
      });

      setStatusText('Extracting line items & totals with Gemini...');
      const response = await scanReceiptImages({
        receiptImageIds: uploaded.map((u) => u.id),
        householdId: activeHouseholdId,
        workspaceCurrency: activeCurrency,
      });

      setActiveScanDraft({
        response,
        localPreviewUris: pages,
        householdId: activeHouseholdId,
      });
      setPages([]);
      router.push('/expense/review');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to scan receipt right now.';
      setErrorMessage(msg);
      Alert.alert('Scan Failed', msg);
    } finally {
      setScanning(false);
      setStatusText(null);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-950">
      <ScrollView contentContainerClassName="px-5 pt-4 pb-10 max-w-3xl w-full self-center">
        <Text className="text-2xl font-bold text-slate-900 dark:text-white mb-1">
          Scan Receipt
        </Text>
        <Text className="text-xs text-slate-500 dark:text-slate-400 mb-3">
          Capture 1 or more photos for long receipts. Images are deleted automatically after 30 days.
        </Text>

        <WorkspaceSwitcher />

        {errorMessage && (
          <View className="mt-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3.5">
            <Text className="text-xs font-semibold text-red-700 dark:text-red-300">
              {errorMessage}
            </Text>
          </View>
        )}

        <View className="flex-row gap-3 mt-5">
          <TouchableOpacity
            onPress={captureFromCamera}
            disabled={scanning}
            className="flex-1 rounded-2xl bg-emerald-600 p-5 items-center justify-center gap-2"
          >
            <Camera size={24} color="#ffffff" />
            <Text className="text-sm font-bold text-white">Take Photo</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={pickFromLibrary}
            disabled={scanning}
            className="flex-1 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-5 items-center justify-center gap-2"
          >
            <ImagePlus size={24} color="#10b981" />
            <Text className="text-sm font-bold text-slate-800 dark:text-slate-100">
              Upload / Gallery
            </Text>
          </TouchableOpacity>
        </View>

        {/* Multi-page receipt strip */}
        <View className="mt-6">
          <Text className="text-sm font-bold text-slate-900 dark:text-white mb-2">
            Receipt Pages ({pages.length})
          </Text>

          {pages.length === 0 ? (
            <View className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 items-center">
              <Text className="text-sm text-slate-500 dark:text-slate-400 text-center">
                Add one or more photos of your receipt. For long grocery receipts, capture top-to-bottom sections in order.
              </Text>
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="flex-row gap-3 py-1"
            >
              {pages.map((uri, idx) => (
                <View
                  key={`${uri}-${idx}`}
                  className="w-36 rounded-2xl overflow-hidden bg-slate-200 dark:bg-slate-800 border border-slate-300 dark:border-slate-700"
                >
                  <Image source={{ uri }} className="w-36 h-48" resizeMode="cover" />
                  <View className="flex-row items-center justify-between px-2.5 py-2 bg-white dark:bg-slate-900">
                    <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Page {idx + 1}
                    </Text>
                    <TouchableOpacity onPress={() => removePage(idx)}>
                      <Trash2 size={14} color="#ef4444" />
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </ScrollView>
          )}
        </View>

        {/* Extract / Queue CTA */}
        <TouchableOpacity
          onPress={handleExtract}
          disabled={pages.length === 0 || scanning}
          className={`mt-6 rounded-2xl py-4 flex-row items-center justify-center gap-2 ${
            pages.length === 0 || scanning
              ? 'bg-slate-300 dark:bg-slate-800'
              : isOnline
              ? 'bg-emerald-600'
              : 'bg-amber-600'
          }`}
        >
          {scanning ? (
            <>
              <ActivityIndicator color="#ffffff" />
              <Text className="text-sm font-bold text-white ml-2">
                {statusText ?? 'Scanning...'}
              </Text>
            </>
          ) : isOnline ? (
            <>
              <Sparkles size={18} color="#ffffff" />
              <Text className="text-base font-bold text-white">
                Extract & Review Receipt
              </Text>
            </>
          ) : (
            <>
              <CloudOff size={18} color="#ffffff" />
              <Text className="text-base font-bold text-white">
                Save to Offline Queue
              </Text>
            </>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
