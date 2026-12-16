import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The dashboard talks to the runner (runner/server.mjs) through /runner, so the browser never
// needs a different origin and Server-Sent Events stream through the same port.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5190,
    strictPort: true,
    // The Hafletna fonts live in the Frontend app; read them from there instead of copying them
    fs: { allow: ['.', '../Frontend/public/fonts'] },
    proxy: {
      '/runner': {
        target: 'http://127.0.0.1:4100',
        rewrite: (p) => p.replace(/^\/runner/, ''),
      },
    },
  },
})
