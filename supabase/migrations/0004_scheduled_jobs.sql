-- =============================================================================
-- Scheduled Jobs via pg_cron + pg_net
-- 1. Daily 02:00 UTC: strict 30-day receipt image deletion + 24h draft cleanup
-- 2. Daily 00:15 UTC: materialize due recurring expenses
--
-- Before enabling in production, store these Vault secrets in Supabase:
--   select vault.create_secret('https://<project-ref>.supabase.co', 'klip_project_url');
--   select vault.create_secret('<your-cron-secret>', 'klip_cron_secret');
-- =============================================================================

create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'klip-cleanup-expired-receipts',
  '0 2 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'klip_project_url') || '/functions/v1/cleanup-expired-receipts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'klip_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

select cron.schedule(
  'klip-process-recurring-expenses',
  '15 0 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'klip_project_url') || '/functions/v1/process-recurring',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'klip_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
