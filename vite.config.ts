import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // 忽略 Rust 编译输出与外部资产归档目录，避免无谓刷新
      ignored: ['**/src-tauri/**', '**/skins/**', '**/raw_*', '**/out_*', '**/_archive/**'],
    },
  },
});
