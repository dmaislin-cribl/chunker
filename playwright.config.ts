// 1.3.134 UI tests (npm run test:ui): the app in preview mode (made-up Cribl, src/lib/preview.ts) in a real
// browser, light and dark. No workspace is touched. CI runs them after the unit tests (.github/workflows/ci.yml).
import { defineConfig, devices } from '@playwright/test';

const PORT = 5198;
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1440, height: 1000 }, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'light', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 }, colorScheme: 'light' } },
    { name: 'dark', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' } },
  ],
  webServer: { command: `npx vite --port ${PORT} --strictPort --bypass-lock`, url: `http://localhost:${PORT}`, reuseExistingServer: !process.env.CI, timeout: 120_000 },
});
