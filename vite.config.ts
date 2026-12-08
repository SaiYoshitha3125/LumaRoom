import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    // Split vendor code so the app chunk stays small and vendors cache independently.
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'vendor-react';
          if (/node_modules[\\/](@radix-ui|lucide-react)[\\/]/.test(id)) return 'vendor-ui';
          if (/node_modules[\\/](dexie|exifr|zustand|immer)[\\/]/.test(id)) return 'vendor-data';
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    headers: {
      // Required later for SharedArrayBuffer / multi-threaded WASM (libraw-wasm in M8)
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
});
