import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: '../dist-web', emptyOutDir: true },
  // The hub speaks HTTPS with its own self-signed certificate (0005).
  server: { proxy: { '/api': { target: 'https://127.0.0.1:8090', secure: false } } },
});
