import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: './', // the app may be mounted under a path prefix behind a proxy
  plugins: [react()],
  server: {
    host: true, // phones on the same Wi-Fi need to reach the dev server
    port: 5188,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:8787',
      '/ws': { target: 'ws://localhost:8787', ws: true },
    },
  },
})
