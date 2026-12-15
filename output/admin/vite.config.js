import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  root: import.meta.dirname,
  // Reuse the portal's validation and workbook parser without booting the portal.
  plugins: [
    {
      name: 'preview-admin-exports',
      enforce: 'pre',
      transform(code, id) {
        if (id !== resolve(import.meta.dirname, '../../src/App.jsx')) return;
        return (
          code.replace('แจ้งผู้สมัครทางอีเมลเมื่อบันทึก', 'พรีวิวนี้ไม่ส่งอีเมล') +
          '\nexport { AdminApplicationEditPage, parseAdminWorkbook };'
        );
      },
    },
  ],
  publicDir: false,
  envDir: false,
  define: { 'import.meta.env.VITE_BACKEND_ENABLED': '"false"' },
  server: {
    host: 'localhost',
    port: 5190,
    strictPort: true,
    fs: { allow: [resolve(import.meta.dirname, '../..')] },
    watch: { usePolling: true, interval: 450, ignored: ['**/.taste-skill/**', '**/shots/**'] },
  },
});
