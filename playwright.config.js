import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.PORT ?? 3100)
const baseURL = process.env.BASE_URL ?? `http://localhost:${port}`

/**
 * End-to-end tests against the dev app. Starts it on port 3100 unless it
 * already runs there, beside any dev server on another port; set BASE_URL
 * for another address. Uses the installed Google Chrome: Playwright's own
 * browsers aren't needed.
 */
export default defineConfig({
  testDir: './dev',
  testMatch: '**/e2e.spec.{ts,js}',
  // One document, edited step by step.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  // The dev server compiles the admin and the preview on first use.
  timeout: 90_000,
  expect: { timeout: 10_000 },
  projects: [
    {
      name: 'chrome',
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        viewport: { height: 1000, width: 1680 },
      },
    },
  ],
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `pnpm exec next dev dev --port ${port}`,
    // Its own build folder, media folder and in-memory database: a dev server
    // may run beside it.
    env: { VELLUM_DIST_DIR: '.next/e2e', VELLUM_MEDIA_DIR: '.next/e2e/media' },
    reuseExistingServer: true,
    timeout: 180_000,
    url: `${baseURL}/admin`,
  },
})
