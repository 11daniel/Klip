import { Platform } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';
import { supabase } from '@/lib/supabase';
import {
  DraftLineItem,
  ScanReceiptResponse,
  SplitType,
} from '@/types/database';
import { SplitAllocation } from '@/domain/splitting';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'application/pdf': 'pdf',
};

/**
 * Compresses and resizes receipt image to max 1600px width, JPEG 80% quality
 * on mobile for fast uploads, minimal token usage, and crisp OCR legibility.
 */
export async function compressReceiptImage(uri: string): Promise<string> {
  if (Platform.OS === 'web') {
    return uri;
  }
  const result = await ImageManipulator.manipulateAsync(
    uri,
    [{ resize: { width: 1600 } }],
    { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG }
  );
  return result.uri;
}

/**
 * Uploads 1..N receipt page images to private Supabase Storage (`receipts` bucket)
 * and creates `draft` rows in `receipt_images` (30-day retention starts on upload).
 * Uses ArrayBuffer for reliable cross-platform uploads (iOS, Android, Web) and
 * cleans up orphaned storage files if the database insert fails.
 */
export async function uploadReceiptDraftPages(params: {
  userId: string;
  householdId: string | null;
  imageUris: string[];
}): Promise<Array<{ id: string; storage_path: string }>> {
  const { userId, householdId, imageUris } = params;
  const prefix = householdId ? `household/${householdId}` : `personal/${userId}`;
  const uploaded: Array<{ id: string; storage_path: string }> = [];

  for (let i = 0; i < imageUris.length; i++) {
    const preparedUri = await compressReceiptImage(imageUris[i]);
    const response = await fetch(preparedUri);
    if (!response.ok) {
      throw new Error(`Unable to read receipt image #${i + 1}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength === 0) {
      throw new Error(`Receipt image #${i + 1} is empty`);
    }

    const detectedType =
      Platform.OS === 'web'
        ? (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || 'image/jpeg')
        : 'image/jpeg';
    const contentType = MIME_TO_EXT[detectedType] ? detectedType : 'image/jpeg';
    const ext = MIME_TO_EXT[contentType] ?? 'jpg';

    const fileName = `${Date.now()}_p${i}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const storagePath = `${prefix}/${fileName}`;

    const { error: uploadErr } = await supabase.storage
      .from('receipts')
      .upload(storagePath, arrayBuffer, {
        contentType,
        upsert: false,
      });

    if (uploadErr) throw uploadErr;

    const { data: row, error: dbErr } = await supabase
      .from('receipt_images')
      .insert({
        uploaded_by: userId,
        household_id: householdId,
        storage_path: storagePath,
        page_index: i,
        status: 'draft',
      })
      .select('id, storage_path')
      .single();

    if (dbErr || !row) {
      // Avoid leaving an orphaned file in Storage if the DB insert fails
      await supabase.storage.from('receipts').remove([storagePath]);
      throw dbErr ?? new Error('Failed to create receipt image record');
    }

    uploaded.push({ id: row.id, storage_path: row.storage_path });
  }

  return uploaded;
}

/**
 * Calls the `scan-receipt` Supabase Edge Function and surfaces server error details.
 */
export async function scanReceiptImages(params: {
  receiptImageIds: string[];
  householdId: string | null;
  workspaceCurrency: string;
}): Promise<ScanReceiptResponse> {
  const { data, error } = await supabase.functions.invoke<ScanReceiptResponse>('scan-receipt', {
    body: {
      receipt_image_ids: params.receiptImageIds,
      household_id: params.householdId,
      workspace_currency: params.workspaceCurrency,
    },
  });

  if (error) {
    // Surface JSON error body from Edge Function when available
    let message = error.message;
    const context = (error as { context?: Response }).context;
    if (context && typeof context.json === 'function') {
      try {
        const body = await context.json();
        if (body?.error) {
          message = body.details ? `${body.error}: ${body.details}` : body.error;
        }
      } catch {
        // Keep default FunctionsHttpError message
      }
    }
    throw new Error(message);
  }

  if (!data) throw new Error('No extraction data returned from scan-receipt');
  return data;
}

/**
 * Immediately deletes discarded draft images from Storage and marks rows discarded.
 */
export async function discardReceiptDraft(receiptImageIds: string[]): Promise<void> {
  if (receiptImageIds.length === 0) return;

  const { data: rows, error: selErr } = await supabase
    .from('receipt_images')
    .select('id, storage_path')
    .in('id', receiptImageIds);
  if (selErr) throw selErr;

  const paths = (rows ?? [])
    .map((r) => r.storage_path)
    .filter((p): p is string => Boolean(p));

  if (paths.length > 0) {
    const { error: rmErr } = await supabase.storage.from('receipts').remove(paths);
    if (rmErr) throw rmErr;
  }

  const { error: updErr } = await supabase
    .from('receipt_images')
    .update({
      status: 'discarded',
      storage_path: null,
      image_deleted_at: new Date().toISOString(),
    })
    .in('id', receiptImageIds);
  if (updErr) throw updErr;
}

/**
 * Saves a verified expense (from receipt scan or manual entry), its line items,
 * household splits, and activates attached receipt images with 30-day retention.
 * Rolls back the parent expense row if any child write fails so retries never
 * leave partial or duplicate rows.
 */
export async function saveVerifiedExpense(params: {
  userId: string;
  householdId: string | null;
  paidByUserId: string;
  merchantName: string;
  transactionDate: string;
  originalCurrency: string;
  originalSubtotal: number;
  originalTax: number;
  originalTip: number;
  originalDiscount: number;
  originalTotal: number;
  exchangeRate: number;
  workspaceCurrency: string;
  convertedTotal: number;
  categoryId: string | null;
  paymentMethod: string | null;
  notes: string | null;
  splitType: SplitType;
  aiConfidence: number | null;
  mathMismatch: boolean;
  lineItems: DraftLineItem[];
  splits: SplitAllocation[];
  receiptImageIds: string[];
}): Promise<string> {
  const { data: expense, error: expErr } = await supabase
    .from('expenses')
    .insert({
      user_id: params.userId,
      household_id: params.householdId,
      paid_by_user_id: params.paidByUserId,
      merchant_name: params.merchantName.trim(),
      transaction_date: params.transactionDate,
      original_currency: params.originalCurrency,
      original_subtotal: params.originalSubtotal,
      original_tax: params.originalTax,
      original_tip: params.originalTip,
      original_discount: params.originalDiscount,
      original_total: params.originalTotal,
      exchange_rate: params.exchangeRate,
      workspace_currency: params.workspaceCurrency,
      converted_total: params.convertedTotal,
      category_id: params.categoryId,
      payment_method: params.paymentMethod,
      notes: params.notes,
      split_type: params.splitType,
      ai_confidence: params.aiConfidence,
      math_mismatch: params.mathMismatch,
    })
    .select('id')
    .single();

  if (expErr || !expense) throw expErr ?? new Error('Failed to save expense');

  try {
    // Map tempId -> persisted line_item UUID for itemized splits
    const tempToRealId = new Map<string, string>();
    if (params.lineItems.length > 0) {
      const lineRows = params.lineItems.map((item, idx) => ({
        expense_id: expense.id,
        description: item.description.trim() || 'Item',
        quantity: item.quantity,
        unit_price: item.unit_price,
        discount: item.discount,
        line_total: item.line_total,
        sort_order: idx,
      }));

      const { data: insertedItems, error: liErr } = await supabase
        .from('expense_line_items')
        .insert(lineRows)
        .select('id, sort_order');

      if (liErr) throw liErr;
      (insertedItems ?? []).forEach((row) => {
        const source = params.lineItems[row.sort_order];
        if (source) tempToRealId.set(source.tempId, row.id);
      });
    }

    if (params.householdId && params.splits.length > 0) {
      const splitRows = params.splits.map((s) => ({
        expense_id: expense.id,
        user_id: s.userId,
        owed_amount_workspace: s.amount,
        owed_amount_original:
          params.exchangeRate > 0
            ? Math.round((s.amount / params.exchangeRate) * 100) / 100
            : s.amount,
        percentage: s.percentage,
        assigned_line_item_ids: s.assignedLineItemIds
          .map((tid) => tempToRealId.get(tid))
          .filter((id): id is string => Boolean(id)),
      }));

      const { error: splitErr } = await supabase.from('expense_splits').insert(splitRows);
      if (splitErr) throw splitErr;
    }

    if (params.receiptImageIds.length > 0) {
      const { error: imgErr } = await supabase
        .from('receipt_images')
        .update({
          expense_id: expense.id,
          household_id: params.householdId,
          status: 'active',
        })
        .in('id', params.receiptImageIds);
      if (imgErr) throw imgErr;
    }

    return expense.id;
  } catch (childErr) {
    // Compensating rollback: cascades delete to line_items and splits
    await supabase.from('expenses').delete().eq('id', expense.id);
    throw childErr;
  }
}

export async function getSignedReceiptUrl(storagePath: string): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from('receipts')
    .createSignedUrl(storagePath, 60 * 15);
  if (error || !data) return null;
  return data.signedUrl;
}
