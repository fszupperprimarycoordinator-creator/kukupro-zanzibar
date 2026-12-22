import { defineConfig } from '@playwright/test'
// Runs against the production build, because the offline shell only exists there.
export default defineConfig({
  testDir: 'tests/e2e', timeout: 60_000, workers: 3, fullyParallel: true, reporter: 'list',
  use: { baseURL: 'http://localhost:4173', viewport: { width: 360, height: 740 }, hasTouch: true, locale: 'en-GB', timezoneId: 'Africa/Dar_es_Salaam', acceptDownloads: true },
  webServer: [
    { command: 'DEV_OTP=123456 PORT=54329 npm run dev:server', port: 54329, reuseExistingServer: false },
    { command: 'VITE_SUPABASE_URL=http://localhost:54329 VITE_SUPABASE_ANON_KEY=dev VITE_WEATHER=met_norway npx vite build --outDir node_modules/.e2e && npx vite preview --outDir node_modules/.e2e --port 4173 --strictPort', port: 4173, reuseExistingServer: false },
  ],
})
