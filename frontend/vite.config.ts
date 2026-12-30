import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // In the Docker dev stack on Windows (and macOS), a save on the host sends no file-change event into the
    // container, so Vite kept serving the old module until restarted. docker-compose.yml sets this to poll instead.
    watch: process.env.CHOKIDAR_USEPOLLING === 'true' ? { usePolling: true, interval: 300 } : undefined,
    // Mirrors the nginx /api block in the production image, so the app calls a
    // same-origin /api in both dev and prod and never depends on CORS.
    proxy: {
      // Demo mode's own backend, as nginx routes it (docs/DEMO_MODE.md).
      '/demo/api': {
        target: process.env.VITE_DEMO_API_TARGET ?? 'http://localhost:3001',
        changeOrigin: true,
        rewrite: (path: string) => path.replace(/^\/demo/, ''),
      },
      // A year's portal, /2027/api (contract domain/portalYear.ts): the backend reads the year from the address itself.
      '^/20\\d\\d/api': {
        target: process.env.VITE_API_TARGET ?? 'http://localhost:3000',
        changeOrigin: true,
      },
      '/api': {
        target: process.env.VITE_API_TARGET ?? 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
})
