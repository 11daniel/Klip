import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

/**
 * Strict 30-day receipt image deletion + 24-hour orphan draft cleanup.
 * Invoked daily by pg_cron via pg_net with x-cron-secret header.
 *
 * Permanently removes files from Supabase Storage (`receipts` bucket) while
 * leaving all extracted structured data in `expenses` and `expense_line_items`
 * completely untouched.
 */
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const cronSecret = Deno.env.get('CRON_SECRET');
  const providedSecret = req.headers.get('x-cron-secret');
  if (cronSecret && providedSecret !== cronSecret) {
    return jsonResponse({ error: 'Unauthorized cron invocation' }, 401);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin = createClient(supabaseUrl, serviceRoleKey);

    const nowIso = new Date().toISOString();
    const draftCutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    // 1. Find active receipt images past their 30-day expires_at timestamp
    const { data: expiredImages, error: expErr } = await admin
      .from('receipt_images')
      .select('id, storage_path')
      .eq('status', 'active')
      .lte('expires_at', nowIso)
      .not('storage_path', 'is', null);

    if (expErr) throw expErr;

    // 2. Find abandoned draft uploads older than 24 hours
    const { data: orphanDrafts, error: draftErr } = await admin
      .from('receipt_images')
      .select('id, storage_path')
      .eq('status', 'draft')
      .lte('uploaded_at', draftCutoffIso)
      .not('storage_path', 'is', null);

    if (draftErr) throw draftErr;

    const expiredPaths = (expiredImages ?? [])
      .map((r) => r.storage_path)
      .filter((p): p is string => Boolean(p));

    const draftPaths = (orphanDrafts ?? [])
      .map((r) => r.storage_path)
      .filter((p): p is string => Boolean(p));

    const allPaths = [...expiredPaths, ...draftPaths];

    // Delete in batches of 100 from Storage
    for (let i = 0; i < allPaths.length; i += 100) {
      const batch = allPaths.slice(i, i + 100);
      const { error: rmErr } = await admin.storage.from('receipts').remove(batch);
      if (rmErr) throw rmErr;
    }

    // Update DB rows so structured expenses show "Image expired (30-day policy)"
    if ((expiredImages ?? []).length > 0) {
      const expiredIds = expiredImages!.map((r) => r.id);
      const { error: updErr } = await admin
        .from('receipt_images')
        .update({
          status: 'expired',
          storage_path: null,
          image_deleted_at: nowIso,
        })
        .in('id', expiredIds);
      if (updErr) throw updErr;
    }

    if ((orphanDrafts ?? []).length > 0) {
      const draftIds = orphanDrafts!.map((r) => r.id);
      const { error: updDraftErr } = await admin
        .from('receipt_images')
        .update({
          status: 'discarded',
          storage_path: null,
          image_deleted_at: nowIso,
        })
        .in('id', draftIds);
      if (updDraftErr) throw updDraftErr;
    }

    return jsonResponse({
      expired_deleted: expiredImages?.length ?? 0,
      drafts_deleted: orphanDrafts?.length ?? 0,
      processed_at: nowIso,
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Cleanup failed' },
      500
    );
  }
});
