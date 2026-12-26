import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Expense } from '@/types/database';
import { buildExpensesCsv } from '@/domain/csvExport';

export async function exportExpensesToCsvFile(
  expenses: Expense[],
  filename = `klip-expenses-${new Date().toISOString().slice(0, 10)}.csv`
): Promise<void> {
  const csv = buildExpensesCsv(expenses, true);

  if (Platform.OS === 'web') {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return;
  }

  const fileUri = `${FileSystem.cacheDirectory ?? ''}${filename}`;
  await FileSystem.writeAsStringAsync(fileUri, csv, {
    encoding: FileSystem.EncodingType.UTF8,
  });

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(fileUri, {
      mimeType: 'text/csv',
      dialogTitle: 'Export Klip Expenses CSV',
      UTI: 'public.comma-separated-values-text',
    });
  }
}
