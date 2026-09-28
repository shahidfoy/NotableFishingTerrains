import { defineConfig } from 'vite';

// base './' lets the build be hosted under any path (Telegram Mini Apps just need an HTTPS URL).
export default defineConfig({
  base: './',
  // allowedHosts lets Telegram reach the dev server through an HTTPS tunnel.
  server: { port: 5173, host: true, allowedHosts: ['.trycloudflare.com', '.ngrok-free.app', '.ngrok.app'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
