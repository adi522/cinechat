import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Dev-only middleware so `npm run dev` serves the same /api handlers that
 * Vercel turns into serverless functions. No vercel CLI or login needed locally.
 */
function localApi() {
  return {
    name: 'cinechat-local-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/')) return next();
        const url = new URL(req.url, 'http://localhost');
        const route = url.pathname.replace(/^\/api\//, '').replace(/\/+$/, '') || 'health';
        const file = `/api/${route}.js`;
        try {
          const mod = await server.ssrLoadModule(file);
          res.status = (code) => { res.statusCode = code; return res; };
          res.json = (body) => {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(body));
          };
          res.send = (body) => { res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
          await mod.default(req, res);
        } catch (err) {
          if (String(err && err.message).includes('Failed to load')) {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: `No API route /api/${route}` }));
            return;
          }
          console.error('[api dev]', err);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Internal error in local API handler' }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localApi()],
  server: { port: 5173 },
});
