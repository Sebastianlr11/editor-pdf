import { avisar, dialogo, el } from './util';
import type { Colocar } from './estado';
const CLAVE = 'editor-pdf-firmas', TINTA = '#14247a';
const leer = (): string[] => { try { return JSON.parse(localStorage.getItem(CLAVE) ?? '[]'); } catch { return []; } };
const guardar = (f: string[]) => { try { localStorage.setItem(CLAVE, JSON.stringify(f)); } catch { avisar('No cabe otra firma guardada. Borra alguna.', { error: true }); } };

/** Recorta los bordes vacíos. */
function recortar(c: HTMLCanvasElement): HTMLCanvasElement | null {
  const { width: W, height: H } = c, d = c.getContext('2d')!.getImageData(0, 0, W, H).data;
  let a = W, b = H, x2 = -1, y2 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 12) { a = Math.min(a, x); b = Math.min(b, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); }
  if (x2 < 0) return null;
  const r = el('canvas', { width: x2 - a + 9, height: y2 - b + 9 });
  r.getContext('2d')!.drawImage(c, 4 - a, 4 - b); return r;
}
/** Vuelve transparente el papel de una foto de la firma. */
function quitarPapel(img: ImageBitmap): HTMLCanvasElement {
  const e = Math.min(1, 900 / Math.max(img.width, img.height)), c = el('canvas', { width: Math.round(img.width * e), height: Math.round(img.height * e) }), g = c.getContext('2d')!;
  g.drawImage(img, 0, 0, c.width, c.height);
  const im = g.getImageData(0, 0, c.width, c.height), d = im.data, luz: number[] = [];
  let transparente = false;
  for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 200) transparente = true; luz.push(d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11); }
  if (transparente) return c;
  // Compara cada punto con el papel que tiene alrededor: así las sombras de la foto no quedan.
  const W = c.width, H = c.height, B = 24, bw = Math.ceil(W / B), bh = Math.ceil(H / B), papel = new Float32Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const v: number[] = [];
    for (let j = y * B; j < Math.min(H, y * B + B); j += 2) for (let i = x * B; i < Math.min(W, x * B + B); i += 2) v.push(luz[j * W + i]);
    v.sort((p, q) => p - q); papel[y * bw + x] = v[Math.floor(v.length * .85)];
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x, p = papel[Math.floor(y / B) * bw + Math.floor(x / B)]; d[k * 4 + 3] = Math.max(0, Math.min(255, ((p - luz[k]) / p - .18) * 900)); }
  g.putImageData(im, 0, 0); return c;
}
export async function aColocar(url: string, ancho: number): Promise<Colocar> {
  const b = await fetch(url).then(r => r.blob()), m = await createImageBitmap(b);
  return { png: new Uint8Array(await b.arrayBuffer()), url, proporcion: m.height / m.width, ancho };
}
export async function elegirFirma(): Promise<Colocar | null> {
  const lienzo = el('canvas', { className: 'lienzo', width: 1032, height: 380 }), g = lienzo.getContext('2d')!;
  const texto = el('input', { type: 'text', placeholder: 'Escribe tu nombre' }); texto.setAttribute('aria-label', 'Tu nombre');
  const foto = el('input', { type: 'file', accept: 'image/*' }); foto.setAttribute('aria-label', 'Foto de tu firma');
  const recordar = el('input', { type: 'checkbox', checked: true });
  let modo = 'dibujar', previo: { x: number; y: number } | null = null;
  const limpiar = () => g.clearRect(0, 0, lienzo.width, lienzo.height);
  const punto = (e: PointerEvent) => { const r = lienzo.getBoundingClientRect(); return { x: (e.clientX - r.left) * lienzo.width / r.width, y: (e.clientY - r.top) * lienzo.height / r.height }; };
  lienzo.onpointerdown = e => { if (modo !== 'dibujar') return; lienzo.setPointerCapture(e.pointerId); previo = punto(e); g.fillStyle = TINTA; g.beginPath(); g.arc(previo.x, previo.y, 3, 0, 7); g.fill(); };
  lienzo.onpointermove = e => {
    if (!previo) return;
    for (const v of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const p = punto(v); g.strokeStyle = TINTA; g.lineCap = 'round'; g.lineWidth = Math.max(3, 8 - Math.hypot(p.x - previo.x, p.y - previo.y) / 9); g.beginPath(); g.moveTo(previo.x, previo.y); g.lineTo(p.x, p.y); g.stroke(); previo = p; }
  };
  lienzo.onpointerup = lienzo.onpointercancel = () => { previo = null; };
  texto.oninput = () => { limpiar(); let t = 150; g.fillStyle = TINTA; do g.font = `${t}px "Snell Roundhand","Brush Script MT",cursive`; while (g.measureText(texto.value).width > 960 && (t -= 6) > 20); g.textBaseline = 'alphabetic'; g.fillText(texto.value, 36, 260); };
  foto.onchange = async () => { const f = foto.files?.[0]; if (!f) return; try { const c = quitarPapel(await createImageBitmap(f)); limpiar(); const e = Math.min(1000 / c.width, 360 / c.height); g.drawImage(c, (1032 - c.width * e) / 2, (380 - c.height * e) / 2, c.width * e, c.height * e); } catch { avisar('No pude leer esa foto. Usa JPG o PNG.', { error: true }); } };
  const pest = el('div', { className: 'pestanas' }), ayudas: Record<string, HTMLElement | null> = { dibujar: null, escribir: texto, foto };
  const extra = el('div', { style: { marginBottom: '10px' } });
  const poner = (m: string) => { modo = m; limpiar(); texto.value = ''; foto.value = ''; for (const b of pest.children) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.m === m)); extra.replaceChildren(...(ayudas[m] ? [ayudas[m]] : [])); ayudas[m]?.focus(); };
  for (const [m, t] of [['dibujar', 'Dibujarla'], ['escribir', 'Escribirla'], ['foto', 'Subir una foto']]) pest.append(el('button', { type: 'button', className: 'btn', 'data-m': m, onclick: () => poner(m) }, t));
  poner('dibujar');
  const caja = el('div', { className: 'guardadas' });
  const url = await dialogo<string>('Tu firma', [caja, pest, extra, lienzo, el('div', { className: 'fila' }, el('label', { className: 'fila' }, recordar, 'Guardarla en este computador para la próxima vez'), el('button', { type: 'button', className: 'btn', onclick: () => poner(modo) }, 'Borrar y repetir'))],
    [{ texto: 'Usar esta firma', clase: 'fuerte', valor: () => {
      const c = recortar(lienzo); if (!c) { avisar('Primero dibuja, escribe o sube tu firma.', { error: true }); return undefined; }
      const u = c.toDataURL('image/png'); if (recordar.checked) guardar([u, ...leer()].slice(0, 5)); return u;
    } }], cerrar => {
      const pintar = () => caja.replaceChildren(...leer().map((u, i) => el('div', {}, el('button', { type: 'button', className: 'f', 'aria-label': `Usar la firma guardada ${i + 1}`, onclick: () => cerrar(u) }, el('img', { src: u, alt: '' })),
        el('button', { type: 'button', className: 'x', 'aria-label': `Olvidar la firma guardada ${i + 1}`, onclick: () => { guardar(leer().filter((_, k) => k !== i)); pintar(); } }, '×'))));
      pintar();
    });
  return url ? aColocar(url, 170) : null;
}
