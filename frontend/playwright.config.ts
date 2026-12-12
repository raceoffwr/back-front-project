import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.CRONA_TEST_URL ?? 'http://127.0.0.1:8080',
    channel: process.env.CRONA_TEST_CHANNEL || undefined,
    trace: 'off',
  },
})
