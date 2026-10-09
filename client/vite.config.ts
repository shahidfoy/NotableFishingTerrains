import { defineConfig } from 'vite';

// base './' lets the build be hosted under any path (Telegram Mini Apps just need an HTTPS URL).
export default defineConfig({
  base: './',
  // allowedHosts lets Telegram reach the dev server through an HTTPS tunnel.
  // /api goes to the GRAM shop server (server/, port 8787) so the game and its shop share one origin,
  // just as they do in production. Unused unless VITE_GRAM_SHOP_API is set.
  server: {
    port: 5173, host: true, allowedHosts: ['.trycloudflare.com', '.ngrok-free.app', '.ngrok.app'],
    proxy: { '/api': 'http://localhost:8787' },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
