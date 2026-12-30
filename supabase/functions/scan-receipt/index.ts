import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { encodeBase64 } from 'https://deno.land/std@0.224.0/encoding/base64.ts';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import {
  ExtractedReceipt,
  RECEIPT_RESPONSE_SCHEMA,
  validateExtractedReceipt,
} from '../_shared/receipt-validation.ts';

interface ScanReceiptRequest {
  receipt_image_ids: string[];
  household_id?: string | null;
  workspace_currency?: string;
}

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const MAX_TOTAL_IMAGE_BYTES = 18 * 1024 * 1024; // stay safely under Gemini's 20MB inline limit

function inferMimeType(storagePath: string, blobType?: string): string {
  if (blobType && blobType !== 'application/octet-stream') {
    return blobType;
  }
  const lower = storagePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.heif')) return 'image/heif';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  return 'image/jpeg';
}

function normalizeIsoDate(raw: string | undefined): string {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    const parsed = new Date(`${raw.trim()}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
  }
  return new Date().toISOString().slice(0, 10);
}

async function fetchExchangeRate(
  fromCurrency: string,
  toCurrency: string,
  date: string
): Promise<number> {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to) return 1.0;

  const endpoints = [
    `https://api.frankfurter.app/${encodeURIComponent(date)}?from=${from}&to=${to}`,
    `https://api.frankfurter.app/latest?from=${from}&to=${to}`,
  ];

  for (const url of endpoints) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const data = await res.json();
      const rate = data?.rates?.[to];
      if (typeof rate === 'number' && rate > 0) {
        return rate;
      }
    } catch {
      // Try fallback endpoint
    }
  }
  return 1.0;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return jsonResponse({ error: 'Missing or invalid Authorization header' }, 401);
    }
    const jwt = authHeader.slice('Bearer '.length).trim();

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const geminiApiKey = Deno.env.get('GEMINI_API_KEY')?.trim();
    const geminiModel = Deno.env.get('GEMINI_MODEL')?.trim() || DEFAULT_GEMINI_MODEL;

    if (!geminiApiKey) {
      return jsonResponse({ error: 'GEMINI_API_KEY is not configured' }, 500);
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(jwt);
    if (authError || !user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const body: ScanReceiptRequest = await req.json();
    const imageIds = Array.isArray(body.receipt_image_ids) ? body.receipt_image_ids : [];
    if (imageIds.length === 0) {
      return jsonResponse({ error: 'receipt_image_ids must not be empty' }, 400);
    }

    // Fetch receipt image rows (RLS ensures the user has access)
    const { data: images, error: imgError } = await supabase
      .from('receipt_images')
      .select('id, storage_path, page_index, status')
      .in('id', imageIds)
      .order('page_index', { ascending: true });

    if (imgError) {
      return jsonResponse({ error: `Failed to query receipt_images: ${imgError.message}` }, 500);
    }
    if (!images || images.length === 0) {
      return jsonResponse({ error: 'Receipt images not found or inaccessible' }, 404);
    }

    // Download each receipt page image and encode for Gemini multimodal request
    const imageParts = [];
    let totalBytes = 0;

    for (const img of images) {
      if (!img.storage_path || img.status === 'expired' || img.status === 'discarded') {
        continue;
      }
      const { data: blob, error: dlError } = await supabase.storage
        .from('receipts')
        .download(img.storage_path);
      if (dlError || !blob) {
        return jsonResponse(
          { error: `Failed to download ${img.storage_path}: ${dlError?.message ?? 'empty'}` },
          500
        );
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      totalBytes += bytes.byteLength;
      if (totalBytes > MAX_TOTAL_IMAGE_BYTES) {
        return jsonResponse(
          { error: 'Total receipt image size exceeds the 18 MB limit. Try fewer or smaller photos.' },
          413
        );
      }
      imageParts.push({
        inlineData: {
          mimeType: inferMimeType(img.storage_path, blob.type),
          data: encodeBase64(bytes),
        },
      });
    }

    if (imageParts.length === 0) {
      return jsonResponse({ error: 'No active receipt images found to scan' }, 400);
    }

    const prompt = [
      'You are a high-precision receipt parser for an expense tracking app.',
      'Examine all provided receipt page image(s) in order (they may be consecutive photos of one long receipt).',
      'Extract the merchant name, transaction date (YYYY-MM-DD), ISO-4217 currency code (e.g. PHP, USD, EUR, JPY), subtotal, tax, tip/service charge, discount, grand total, payment method (e.g. Cash, Visa, GCash, Mastercard, or null), suggested category, and every line item without duplicating overlapping items across pages.',
      'For each line item provide description, quantity, unit_price, discount (0 if none), line_total, and confidence (0.0-1.0).',
      'Set overall_confidence and field_confidences honestly based on legibility (0.0-1.0).',
      'Never invent items; if subtotal is not printed, set subtotal = total - tax - tip + discount.',
    ].join('\n');

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`;

    const geminiRes = await fetch(geminiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': geminiApiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: prompt }, ...imageParts],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: RECEIPT_RESPONSE_SCHEMA,
        },
      }),
    });

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      return jsonResponse(
        { error: `Gemini (${geminiModel}) extraction failed`, details: errText },
        502
      );
    }

    const geminiJson = await geminiRes.json();
    const parts: Array<{ text?: string; thought?: boolean }> =
      geminiJson?.candidates?.[0]?.content?.parts ?? [];
    const rawText = parts
      .filter((p) => typeof p.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('')
      .trim();

    if (!rawText) {
      return jsonResponse({ error: `Empty response from Gemini (${geminiModel})` }, 502);
    }

    let extracted: ExtractedReceipt;
    try {
      extracted = JSON.parse(rawText);
    } catch {
      return jsonResponse(
        { error: 'Gemini returned invalid JSON', details: rawText.slice(0, 500) },
        502
      );
    }

    extracted.transaction_date = normalizeIsoDate(extracted.transaction_date);
    extracted.line_items = Array.isArray(extracted.line_items) ? extracted.line_items : [];

    const validation = validateExtractedReceipt(extracted);

    const workspaceCurrency = (body.workspace_currency || extracted.currency || 'PHP').toUpperCase();
    const originalCurrency = (extracted.currency || workspaceCurrency).toUpperCase();
    const exchangeRate = await fetchExchangeRate(
      originalCurrency,
      workspaceCurrency,
      extracted.transaction_date
    );
    const convertedTotal =
      Math.round((Number(extracted.total || 0) * exchangeRate + Number.EPSILON) * 100) / 100;

    // Duplicate detection: same workspace, date within ±1 day, total within ±0.01
    const txDate = new Date(`${extracted.transaction_date}T00:00:00Z`);
    const minDate = new Date(txDate.getTime() - 86400000).toISOString().slice(0, 10);
    const maxDate = new Date(txDate.getTime() + 86400000).toISOString().slice(0, 10);

    let dupQuery = supabase
      .from('expenses')
      .select('id, merchant_name, transaction_date, original_total, original_currency')
      .gte('transaction_date', minDate)
      .lte('transaction_date', maxDate)
      .gte('original_total', Math.max(0, Number(extracted.total || 0) - 0.01))
      .lte('original_total', Number(extracted.total || 0) + 0.01)
      .limit(5);

    if (body.household_id) {
      dupQuery = dupQuery.eq('household_id', body.household_id);
    } else {
      dupQuery = dupQuery.is('household_id', null).eq('user_id', user.id);
    }

    const { data: candidates, error: dupErr } = await dupQuery;
    if (dupErr) {
      console.warn('Duplicate check query failed:', dupErr.message);
    }

    const normalizedMerchant = (extracted.merchant_name || '').trim().toLowerCase();
    const duplicate_candidates = (candidates ?? []).filter((c) => {
      const existing = c.merchant_name.trim().toLowerCase();
      return (
        existing === normalizedMerchant ||
        (normalizedMerchant.length >= 3 && existing.includes(normalizedMerchant)) ||
        (existing.length >= 3 && normalizedMerchant.includes(existing))
      );
    });

    return jsonResponse({
      model: geminiModel,
      extracted,
      validation,
      fx: {
        original_currency: originalCurrency,
        workspace_currency: workspaceCurrency,
        exchange_rate: exchangeRate,
        converted_total: convertedTotal,
      },
      duplicate_candidates,
      receipt_image_ids: imageIds,
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Unexpected scan error' },
      500
    );
  }
});
