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
    if (!authHeader) {
      return jsonResponse({ error: 'Missing Authorization header' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const geminiApiKey = Deno.env.get('GEMINI_API_KEY');
    if (!geminiApiKey) {
      return jsonResponse({ error: 'GEMINI_API_KEY is not configured' }, 500);
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const body: ScanReceiptRequest = await req.json();
    const imageIds = body.receipt_image_ids ?? [];
    if (imageIds.length === 0) {
      return jsonResponse({ error: 'receipt_image_ids must not be empty' }, 400);
    }

    // Fetch receipt image rows (RLS ensures the user has access)
    const { data: images, error: imgError } = await supabase
      .from('receipt_images')
      .select('id, storage_path, page_index')
      .in('id', imageIds)
      .order('page_index', { ascending: true });

    if (imgError || !images || images.length === 0) {
      return jsonResponse({ error: 'Receipt images not found or inaccessible' }, 404);
    }

    // Download each receipt page image and encode for Gemini multimodal request
    const imageParts = [];
    for (const img of images) {
      if (!img.storage_path) continue;
      const { data: blob, error: dlError } = await supabase.storage
        .from('receipts')
        .download(img.storage_path);
      if (dlError || !blob) {
        return jsonResponse({ error: `Failed to download ${img.storage_path}` }, 500);
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      imageParts.push({
        inlineData: {
          mimeType: blob.type || 'image/jpeg',
          data: encodeBase64(bytes),
        },
      });
    }

    const prompt = [
      'You are a high-precision receipt parser for an expense tracking app.',
      'Examine all provided receipt page image(s) in order (they may be consecutive photos of one long receipt).',
      'Extract the merchant name, transaction date (YYYY-MM-DD), ISO-4217 currency code (e.g. PHP, USD, EUR, JPY), subtotal, tax, tip/service charge, discount, grand total, payment method (e.g. Cash, Visa, GCash, Mastercard, or null), suggested category, and every line item without duplicating overlapping items across pages.',
      'For each line item provide description, quantity, unit_price, discount (0 if none), line_total, and confidence (0.0-1.0).',
      'Set overall_confidence and field_confidences honestly based on legibility (0.0-1.0).',
      'Never invent items; if subtotal is not printed, set subtotal = total - tax - tip + discount.',
    ].join('\n');

    const geminiUrl =
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiApiKey}`;

    const geminiRes = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
      return jsonResponse({ error: 'Gemini extraction failed', details: errText }, 502);
    }

    const geminiJson = await geminiRes.json();
    const rawText = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return jsonResponse({ error: 'Empty response from Gemini' }, 502);
    }

    const extracted: ExtractedReceipt = JSON.parse(rawText);
    const validation = validateExtractedReceipt(extracted);

    const workspaceCurrency = (body.workspace_currency || extracted.currency || 'PHP').toUpperCase();
    const originalCurrency = (extracted.currency || workspaceCurrency).toUpperCase();
    const exchangeRate = await fetchExchangeRate(
      originalCurrency,
      workspaceCurrency,
      extracted.transaction_date
    );
    const convertedTotal = Math.round((extracted.total * exchangeRate + Number.EPSILON) * 100) / 100;

    // Duplicate detection: same workspace, date within ±1 day, total within ±0.01
    const txDate = new Date(extracted.transaction_date);
    const minDate = new Date(txDate.getTime() - 86400000).toISOString().slice(0, 10);
    const maxDate = new Date(txDate.getTime() + 86400000).toISOString().slice(0, 10);

    let dupQuery = supabase
      .from('expenses')
      .select('id, merchant_name, transaction_date, original_total, original_currency')
      .gte('transaction_date', minDate)
      .lte('transaction_date', maxDate)
      .gte('original_total', Math.max(0, extracted.total - 0.01))
      .lte('original_total', extracted.total + 0.01)
      .limit(5);

    if (body.household_id) {
      dupQuery = dupQuery.eq('household_id', body.household_id);
    } else {
      dupQuery = dupQuery.is('household_id', null).eq('user_id', user.id);
    }

    const { data: candidates } = await dupQuery;
    const normalizedMerchant = extracted.merchant_name.trim().toLowerCase();
    const duplicate_candidates = (candidates ?? []).filter((c) => {
      const existing = c.merchant_name.trim().toLowerCase();
      return (
        existing === normalizedMerchant ||
        existing.includes(normalizedMerchant) ||
        normalizedMerchant.includes(existing)
      );
    });

    return jsonResponse({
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
