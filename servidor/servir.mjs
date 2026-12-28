// Servidor mínimo: solo responde a este computador y solo entrega los archivos de la app.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { crearBuscador } from './letras.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const PUERTO = Number(process.env.PUERTO || 4517), URL_APP = `http://127.0.0.1:${PUERTO}/`;
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.gz': 'application/octet-stream' };
// La página no puede hablar con ningún sitio de internet: los PDF no pueden salir de aquí.
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' data: blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const buscar = crearBuscador();
const abrir = () => { if (!process.env.SIN_ABRIR) execFile('open', [URL_APP], () => {}); };

const servidor = http.createServer((req, res) => {
  const fin = (c, t = '') => { res.writeHead(c, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(t); };
  if (!['127.0.0.1', 'localhost'].includes((req.headers.host || '').split(':')[0])) return fin(403);
  if (req.method !== 'GET' && req.method !== 'HEAD') return fin(405);
  let u; try { u = new URL(req.url, URL_APP); } catch { return fin(400); }
  if (u.pathname === '/hola') return fin(200, 'editor-pdf');
  let archivo;
  if (u.pathname === '/letras') {
    archivo = buscar(u.searchParams.get('f'), u.searchParams.get('n') === '1', u.searchParams.get('c') === '1');
    if (!archivo) return fin(204);
  } else {
    let ruta; try { ruta = decodeURIComponent(u.pathname); } catch { return fin(400); }
    archivo = path.join(RAIZ, ruta === '/' ? 'index.html' : ruta);
    if (!archivo.startsWith(RAIZ + path.sep)) return fin(403);
  }
  fs.readFile(archivo, (e, d) => {
    if (e) return fin(404, 'No existe');
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(archivo)] || 'application/octet-stream', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': u.pathname.startsWith('/assets/') ? 'max-age=31536000, immutable' : 'no-cache' });
    res.end(d);
  });
});
servidor.on('error', async e => {
  if (e.code !== 'EADDRINUSE') throw e;
  const ya = await fetch(URL_APP + 'hola').then(r => r.text()).catch(() => '');
  if (ya === 'editor-pdf') { console.log('El editor ya estaba abierto.'); abrir(); }
  else { console.error(`Otro programa está usando el puerto ${PUERTO}.`); process.exitCode = 1; }
});
servidor.listen(PUERTO, '127.0.0.1', () => { console.log(`Editor PDF listo en ${URL_APP}\nDeja esta ventana abierta mientras lo usas. Para cerrarlo, cierra la ventana.`); abrir(); });
