import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5183, host: '0.0.0.0' },
  // Vite 5's default browser floor. Vite 8's default (Safari 16.4) would drop
  // the iOS 15 devices the packages still support.
  build: { target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'] }
});
