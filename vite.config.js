import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

const ignoredWatchPaths = [
  '**/output/**',
  '**/outputs/**',
  '**/playwright-report/**',
  '**/test-results/**',
  '**/test-results-*/**',
];

export default defineConfig({
  plugins: [tailwindcss()],
  server: {
    // Select polling before the watcher picks macOS native file events.
    watch: {
      ...(process.env.CHOKIDAR_USEPOLLING === 'true' ? { usePolling: true } : {}),
      ignored: ignoredWatchPaths,
    },
    proxy: { '/api': `http://127.0.0.1:${process.env.E2E_API_PORT || 3001}` },
  },
});
