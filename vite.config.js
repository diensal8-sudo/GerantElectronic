import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { handleApiRequest } from './server/api.js';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  Object.assign(process.env, loadEnv(mode, process.cwd(), ''));
  return {
    base: './',
    plugins: [
      react(),
      {
        name: 'turso-api',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (!req.url?.startsWith('/api/')) return next();
            void handleApiRequest(req, res);
          });
        }
      }
    ],
    server: {
      host: '127.0.0.1',
      port: 3000,
      open: true
    }
  };
});
