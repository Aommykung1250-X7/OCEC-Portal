import { defineConfig } from '@playwright/test';

const staged = process.env.PORTAL_STAGED_UPLOADS_ENABLED === 'true';
const apiPort = Number(process.env.E2E_API_PORT || (staged ? 3011 : 3001));
const webPort = Number(process.env.E2E_WEB_PORT || (staged ? 5183 : 5173));
const outputDir = process.env.E2E_OUTPUT_DIR || (staged ? 'test-results/staged' : 'test-results/standard');

const browserName = process.env.E2E_BROWSER_NAME || 'chromium';
const serverEnv = { ...process.env, E2E_API_PORT: String(apiPort), E2E_WEB_PORT: String(webPort) };

export default defineConfig({
  testDir: './test/e2e',
  testMatch: '**/*.spec.js',
  outputDir,
  workers: 1,
  use: {
    baseURL: `http://127.0.0.1:${webPort}`,
    browserName,
    ...(process.env.E2E_BROWSER_CHANNEL ? { channel: process.env.E2E_BROWSER_CHANNEL } : {}),
  },
  webServer: [
    {
      command: 'node test/e2e/api-server.js',
      url: `http://127.0.0.1:${apiPort}/api/health`,
      env: serverEnv,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${webPort} --strictPort`,
      url: `http://127.0.0.1:${webPort}`,
      env: serverEnv,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
