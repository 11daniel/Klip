# Klip — Receipt Clipper & Household Expense Tracker

Cross-platform expense tracker for **Web, iOS, and Android** (Expo + React Native + NativeWind) backed by **Supabase** and **Gemini 2.5 Flash**.

## Key Features
- **High-Accuracy Receipt Scanning:** Multi-photo capture for long receipts with Gemini 2.5 Flash structured extraction (merchant, date, subtotal, tax, tip, discount, grand total, currency, payment method, category, and full line items).
- **Mandatory Accuracy Review:** Live math reconciliation (`sum(line_items) == subtotal` and `subtotal + tax + tip - discount == total`), low-confidence OCR field highlights, and duplicate receipt detection before saving.
- **Strict 30-Day Image Auto-Deletion:** Receipt photos are stored in a private Supabase Storage bucket and automatically deleted after 30 days by a daily `pg_cron` job (`cleanup-expired-receipts`), while all extracted structured data and line items are saved permanently in PostgreSQL.
- **Personal + Household Spaces:** Create or join households via invite code with Admin/Member RLS roles, flexible splitting (Equal, Exact, Percentage, or **Per Line Item**), and simplified **"Who Owes Whom"** settlements.
- **Full Expense Suite:** Manual entry, offline capture queue, recurring expenses, monthly category budgets with alerts, SVG analytics charts, multi-currency auto-conversion, full-text + line-item search, and RFC 4180 CSV export.

## Local Setup

1. **Install dependencies**
   ```bash
   npm install --legacy-peer-deps
   ```

2. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```
   Fill in `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`.

3. **Start Supabase & apply migrations**
   ```bash
   npx supabase start
   npx supabase db push
   ```
   Set Edge Function secrets:
   ```bash
   npx supabase secrets set GEMINI_API_KEY=your-key CRON_SECRET=your-random-secret
   npx supabase functions deploy scan-receipt cleanup-expired-receipts process-recurring
   ```

4. **Run the app**
   - Web: `npm run web`
   - iOS / Android: `npm start` (Expo Go or EAS development build)

5. **Run tests & builds**
   ```bash
   npm test
   npm run typecheck
   npm run build:web
   ```
