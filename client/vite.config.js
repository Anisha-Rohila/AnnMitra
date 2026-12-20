import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Forward API calls to the local server during development.
    proxy: {
      '/api': 'http://localhost:4000',
    },
  },
});
