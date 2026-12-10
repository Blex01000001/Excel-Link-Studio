import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Single self-contained HTML: all JS/CSS (and the inlined Worker) live in dist/index.html.
export default defineConfig({
  plugins: [viteSingleFile()],
  worker: { format: 'iife' },
  build: {
    target: 'es2022',
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    cssCodeSplit: false,
    chunkSizeWarningLimit: Number.MAX_SAFE_INTEGER,
  },
  test: { include: ['tests/**/*.test.ts'] },
});
