import { defineConfig } from '@playwright/test';

// Each test starts its own copy of the app with its own data. Run `pnpm build` first, or set INSIGHT_APP to test a packaged app.
export default defineConfig({
  testDir: 'e2e', testMatch: process.env.SPEED ? 'speed.ts' : process.env.DEMO ? 'demo.ts' : '*.spec.ts', timeout: 45_000, expect: { timeout: 5_000 }, fullyParallel: true, workers: process.env.SPEED ? 1 : 4, reporter: [['list']], outputDir: 'dist/e2e', forbidOnly: true,
});
