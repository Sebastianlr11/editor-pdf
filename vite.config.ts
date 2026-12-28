import fs from 'node:fs';
import { defineConfig } from 'vitest/config';
import { crearBuscador } from './servidor/letras.mjs';
// En la web no está el servidor propio: la regla que impide hablar con otros sitios va dentro de la página.
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' data: blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; base-uri 'none'; form-action 'none'";
export default defineConfig(({ mode }) => ({
  base: mode === 'web' ? './' : '/',
  build: { outDir: mode === 'web' ? 'dist-web' : 'dist', target: 'es2022', chunkSizeWarningLimit: 3000 },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['mupdf'] },
  server: { host: '127.0.0.1' },
  test: { include: ['pruebas/*.test.ts'], testTimeout: 20000 },
  plugins: [{
    name: 'seguridad-web',
    transformIndexHtml: () => mode === 'web' ? [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' as const }] : [],
  }, {
    name: 'letras',
    configureServer(s) {
      const buscar = crearBuscador();
      s.middlewares.use('/letras', (req, res) => {
        const q = new URL(req.url ?? '', 'http://x').searchParams, a = buscar(q.get('f') ?? '', q.get('n') === '1', q.get('c') === '1');
        if (!a) { res.statusCode = 204; res.end(); } else fs.createReadStream(a).pipe(res);
      });
    },
  }],
}));
