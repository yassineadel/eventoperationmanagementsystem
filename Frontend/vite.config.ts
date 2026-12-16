import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const headers = {
  'Content-Security-Policy': "base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'microphone=(self), camera=(self), geolocation=(self)',
}

export default defineConfig({
  plugins: [react()],
  server: { headers },
  preview: { headers },
})
