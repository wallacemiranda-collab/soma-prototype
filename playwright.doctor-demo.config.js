import { defineConfig } from '@playwright/test'

process.env.TZ = 'America/Sao_Paulo'

export default defineConfig({
  testDir: './tests/doctor-demo-browser',
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4175',
    viewport: { width: 390, height: 844 },
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: {
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    },
  },
  webServer: {
    command: `"${process.execPath}" node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4175 --strictPort`,
    url: 'http://127.0.0.1:4175',
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
    env: {
      VITE_DOCTOR_DEMO_ENABLED: 'true',
      VITE_DOCTOR_DEMO_PREVIEW: 'true',
      VITE_SUPABASE_URL: 'https://endo-tests.invalid',
      VITE_SUPABASE_ANON_KEY: 'sb_publishable_synthetic_browser_tests',
      VITE_CALCULATORS_ENABLED: 'true',
      VITE_HOMOLOGATION_ENABLED: 'false',
      VITE_CLINICAL_INTEGRATION_ENABLED: 'false',
      VITE_CLINICAL_PREVIEW_ENABLED: 'false',
      VITE_PHASE3_PREVIEW_ENABLED: 'false',
      VITE_GOOGLE_AUTH_ENABLED: 'false',
    },
  },
})
