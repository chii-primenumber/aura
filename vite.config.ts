import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  optimizeDeps: { entries: ['index.html'], include: ['pinyin-pro'] },
  server: {
    port: 5178,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**', '**/installer/src-tauri/**', '**/release/**'],
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
