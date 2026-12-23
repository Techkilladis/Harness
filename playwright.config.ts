import { defineConfig } from '@playwright/test'

// Harness windows open off-screen and unfocused, so a test run never interrupts other work.
// Set HARNESS_TEST_BACKGROUND=0 to watch a test. Every launch passes process.env on to Harness.
process.env.HARNESS_TEST_BACKGROUND ??= '1'

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
})
