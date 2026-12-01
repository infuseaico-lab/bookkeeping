import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const demo = process.env.VITE_DEMO === '1';

export default defineConfig({
  plugins: [react()],
  base: demo ? './' : '/',
  build: demo
    ? // Demo: one JS bundle so scripts/inline-demo.mjs can produce a single self-contained HTML page.
      { outDir: 'dist-demo', rollupOptions: { output: { inlineDynamicImports: true } } }
    : {
        rollupOptions: {
          output: {
            manualChunks: {
              react: ['react', 'react-dom', 'react-router-dom'],
              supabase: ['@supabase/supabase-js'],
            },
          },
        },
      },
});
