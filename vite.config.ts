import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      '@shared': path.resolve(import.meta.dirname, './shared'),
    },
  },
  server: {
    // One app port and one API port: the app on 5175, the API on 8788 (API_PORT).
    port: 5175,
    strictPort: true,
    // The API server holds the secret keys. The browser never sees them.
    // ws: the live camera relay (/api/live) is a WebSocket.
    proxy: { '/api': { target: `http://localhost:${process.env.API_PORT ?? 8788}`, ws: true } },
  },
})
