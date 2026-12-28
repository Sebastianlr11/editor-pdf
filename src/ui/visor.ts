import type { BloqueTexto, LineaTexto, Objeto, Punto, Rect } from '../motor/tipos';
import { estado } from './estado';
import { motor } from './motor';
import { $, avisar, el, fallo, hexARGB, pedirTexto, rgbAHex } from './util';

interface Vista { caja: HTMLElement; lienzo: HTMLCanvasElement; capa: HTMLElement; visible: boolean; pintada: string; turno: number }
let vistas: Vista[] = [];
let cambio: () => Promise<void> = async () => {};
let usarHerramienta: (h: 'mover') => void = () => {}, opcionesNormales: () => void = () => {};
export const alCambiar = (f: () => Promise<void>, g: (h: 'mover') => void, o: () => void) => { cambio = f; usarHerramienta = g; opcionesNormales = o; };
/** Ejecuta un cambio en el PDF y refresca la pantalla. */
export async function hacer<T>(f: () => Promise<T>): Promise<T | undefined> {
  try { const r = await f(); estado.sucio = true; await cambio(); return r; } catch (e) { fallo(e); await cambio(); return undefined; }
}
let hallados: { pagina: number; rects: Rect[] }[] = [];
export const mostrarHallados = (h: typeof hallados) => { hallados = h; refrescarCapas(); if (h.length) irA(h[0].pagina, h[0].rects[0][1]); };

const ojo = new IntersectionObserver(es => {
  for (const e of es) { const v = vistas.find(x => x.caja === e.target); if (v) { v.visible = e.isIntersecting; if (v.visible) void pintar(v); } }
}, { root: $('visor'), rootMargin: '600px 0px' });

export function armar() {
  const ps = estado.info!.paginas, visor = $('visor');
  while (vistas.length > ps.length) { const v = vistas.pop()!; ojo.unobserve(v.caja); v.caja.remove(); }
  while (vistas.length < ps.length) {
    const lienzo = el('canvas'), capa = el('div', { className: 'capa' }), caja = el('div', { className: 'pagina', role: 'group', 'aria-label': `Página ${vistas.length + 1}` }, lienzo, capa);
    vistas.push({ caja, lienzo, capa, visible: false, pintada: '', turno: 0 }); visor.append(caja); ojo.observe(caja);
  }
  vistas.forEach((v, i) => { v.caja.style.width = `${ps[i].ancho * estado.zoom}px`; v.caja.style.height = `${ps[i].alto * estado.zoom}px`; if (v.visible) void pintar(v); });
}
export const irA = (i: number, y = 0) => { const v = vistas[i]; if (v) $('visor').scrollTo({ top: v.caja.offsetTop - $('visor').offsetTop + y * estado.zoom - 80, behavior: 'smooth' }); };
export function paginaActual() { const m = $('visor').getBoundingClientRect(), c = m.top + m.height / 2; const i = vistas.findIndex(v => v.caja.getBoundingClientRect().bottom > c); return i < 0 ? vistas.length - 1 : i; }
export const refrescarCapas = () => { for (const v of vistas) { v.pintada = v.pintada.split('|')[0]; if (v.visible) void pintar(v); } };

// Mientras se dibuja o arrastra con el ratón, la capa no se cambia: se perdería el trazo.
let gesto: Promise<void> | null = null, soltar: () => void = () => {};
let cerrando: Promise<void> | null = null;
const terminaGesto = () => { const g = gesto, f = soltar; if (!g || cerrando === g) return; cerrando = g; setTimeout(() => { if (gesto === g) gesto = null; f(); }); };
$('visor').addEventListener('pointerdown', e => { const t = e.target as HTMLElement; if (e.button || gesto || !t.closest('.capa') || t.closest('.campo,.escribiendo')) return; gesto = new Promise(r => { soltar = r; }); }, true);
for (const n of ['pointerup', 'pointercancel']) addEventListener(n, terminaGesto, true);
addEventListener('pointermove', e => { if (gesto && !e.buttons) terminaGesto(); }, true);

async function pintar(v: Vista) {
  const i = vistas.indexOf(v), foto = `${estado.version}@${estado.zoom}`, clave = `${foto}|${estado.herramienta}`;
  if (v.pintada === clave) return;
  const turno = ++v.turno, soloCapa = v.pintada.split('|')[0] === foto;
  try {
    if (!soloCapa) {
      const { ancho, alto } = estado.info!.paginas[i], e = Math.min(estado.zoom * devicePixelRatio, 5000 / Math.max(ancho, alto));
      const r = await motor.dibujar(i, e);
      if (turno !== v.turno) return;
      v.lienzo.width = r.ancho; v.lienzo.height = r.alto; v.lienzo.getContext('2d')!.putImageData(new ImageData(r.datos, r.ancho, r.alto), 0, 0);
    }
    while (gesto) await gesto;
    if (turno !== v.turno) return;
    const hijos = await capaDe(v, i);
    while (gesto) await gesto;
    if (turno !== v.turno) return;
    ponerCapa(v.capa, hijos); v.pintada = clave;
  } catch (e) {
    // Si la página ya no existe (se quitó o se abrió otro archivo), no es un error.
    const n = await motor.info().then(x => x.paginas.length, () => 0);
    if (i < n && turno === v.turno && v.caja.isConnected && foto.startsWith(`${estado.version}@`)) fallo(e);
  }
}
/** Cambia la capa sin tocar el cuadro o el campo donde se está escribiendo. */
function ponerCapa(capa: HTMLElement, hijos: Node[]) {
  const foco = document.activeElement as HTMLElement | null;
  const vivos = [...capa.children].filter(x => x.classList.contains('escribiendo') || (x === foco && x.classList.contains('campo') && estado.herramienta === 'mover')) as HTMLElement[];
  for (const x of [...capa.childNodes]) if (!vivos.includes(x as HTMLElement)) x.remove();
  // El campo activo conserva su lugar entre los demás, para que Tab siga el orden correcto.
  const campo = vivos.find(x => x.dataset.campo), k = campo ? hijos.findIndex(h => h instanceof HTMLElement && h.dataset.campo === campo.dataset.campo) : -1;
  if (campo && k >= 0) { campo.before(...hijos.slice(0, k)); campo.after(...hijos.slice(k + 1)); }
  else { campo?.remove(); capa.prepend(...hijos); }
}
const poner = (e: HTMLElement, r: Rect) => { const z = estado.zoom; Object.assign(e.style, { left: `${r[0] * z}px`, top: `${r[1] * z}px`, width: `${(r[2] - r[0]) * z}px`, height: `${(r[3] - r[1]) * z}px` }); return e; };
const enPagina = (capa: HTMLElement, e: PointerEvent | MouseEvent): Punto => { const b = capa.getBoundingClientRect(); return [(e.clientX - b.left) / estado.zoom, (e.clientY - b.top) / estado.zoom]; };

async function capaDe(v: Vista, i: number): Promise<Node[]> {
  const h = estado.herramienta, c = v.capa, r: Node[] = hallados.filter(x => x.pagina === i).flatMap(x => x.rects.map(q => poner(el('div', { className: 'hallado' }), q)));
  c.className = 'capa' + (h === 'editar' || h === 'mover' ? '' : h === 'texto' ? ' escribe' : ' cruz');
  c.onpointerdown = c.onpointermove = c.onpointerup = c.onclick = c.onpointerleave = null;
  if (h === 'editar') {
    const bs = await motor.textos(i);
    if (!bs.length) c.onclick = () => avisar('Aquí no hay texto para editar. Si la página es una foto o un escaneado, usa primero «Leer escaneado».');
    for (const b of bs) {
      if (estado.modoTexto === 'parrafo' && b.lineas.length > 1 && b.lineas.every(l => l.horizontal)) r.push(poner(el('div', { className: 'zona', onclick: () => editar(v, i, b, b.lineas[0], true) }), b.rect));
      else for (const l of b.lineas) r.push(poner(el('div', { className: 'zona', onclick: () => editar(v, i, b, l, false) }), l.rect));
    }
  } else if (h === 'mover') {
    for (const f of await motor.campos(i)) {
      const comun = { className: 'campo', title: f.nombre, disabled: f.soloLectura, 'aria-label': f.nombre || 'Campo del formulario' };
      let e: HTMLElement;
      if (f.clase === 'casilla' || f.clase === 'opcion') e = el('input', { ...comun, type: f.clase === 'casilla' ? 'checkbox' : 'radio', checked: f.marcado, onchange: () => hacer(() => motor.llenarCampo(i, f.indice, null)) });
      else if (f.clase === 'lista') { const s = el('select', { ...comun, onchange: () => hacer(() => motor.llenarCampo(i, f.indice, s.value)) }, ...(f.opciones.some(o => o.valor === f.valor) ? [] : [el('option', { value: f.valor }, f.valor || 'Elige…')]), ...f.opciones.map(o => el('option', { value: o.valor }, o.nombre))); s.value = f.valor; e = s; }
      else { const t = f.multilinea ? el('textarea', { ...comun, value: f.valor }) : el('input', { ...comun, type: 'text', value: f.valor }); if (f.maximo > 0) t.maxLength = f.maximo; t.onchange = () => hacer(() => motor.llenarCampo(i, f.indice, t.value)); t.style.fontSize = `${Math.min(12, (f.rect[3] - f.rect[1]) * .65) * estado.zoom}px`; e = t; }
      e.dataset.campo = String(f.indice); r.push(poner(e, f.rect));
    }
    for (const o of await motor.objetos(i)) r.push(cajaObjeto(v, i, o));
    c.onclick = e => { if (e.target === c && estado.objeto) { estado.objeto = null; refrescarCapas(); } };
  } else if (h === 'texto') c.onclick = e => { if (e.target === c) escribirNuevo(v, i, enPagina(c, e)); };
  else if (h === 'nota') c.onclick = async e => { const p = enPagina(c, e), t = await pedirTexto('Nota', 'Se verá como un ícono amarillo que se abre en el lector de PDF.', '', 'area'); if (t?.trim()) { await hacer(() => motor.agregarNota(i, p, t)); usarHerramienta('mover'); } };
  else if (h === 'firma' || h === 'imagen') colocacion(c, i);
  else if (h === 'dibujar') dibujo(c, i);
  else if (h === 'marcar' || h === 'tapar') arrastre(c, i, h);
  if (h === 'tapar') for (const o of (await motor.objetos(i)).filter(o => o.tipo === 'tapado')) r.push(cajaObjeto(v, i, o));
  return r;
}

function cajaObjeto(v: Vista, i: number, o: Objeto): HTMLElement {
  const elegido = estado.objeto?.pagina === i && estado.objeto.indice === o.indice;
  const d = poner(el('div', { className: `objeto${elegido ? ' elegido' : ''}${o.movible ? '' : ' fijo'}`, title: o.tipo === 'nota' ? o.texto : '' }), o.rect);
  const borrar = () => { estado.objeto = null; void hacer(() => motor.borrarObjeto(i, o.indice)); };
  if (elegido) {
    d.append(el('button', { className: 'quitar', 'aria-label': 'Quitar', onpointerdown: (e: Event) => e.stopPropagation(), onclick: (e: Event) => { e.stopPropagation(); borrar(); } }, '×'));
    if (o.tipo === 'imagen' || o.tipo === 'dibujo') d.append(el('div', { className: 'tirador' }));
  }
  d.onpointerdown = e => {
    e.stopPropagation(); if ((e.target as HTMLElement).className === 'quitar') return;
    const escala = (e.target as HTMLElement).className === 'tirador', ini = enPagina(v.capa, e), [a, b, x2, y2] = o.rect, prop = (y2 - b) / (x2 - a || 1);
    let rect: Rect = [...o.rect], movio = false; d.setPointerCapture(e.pointerId);
    d.onpointermove = m => {
      if (!o.movible) return;
      const p = enPagina(v.capa, m), dx = p[0] - ini[0], dy = p[1] - ini[1]; if (!movio && Math.hypot(dx, dy) * estado.zoom < 4) return; movio = true;
      if (escala) { const w = Math.max(12, x2 - a + dx); rect = [a, b, a + w, b + w * prop]; } else rect = [a + dx, b + dy, x2 + dx, y2 + dy];
      poner(d, rect);
    };
    d.onpointerup = d.onpointercancel = () => {
      d.onpointermove = d.onpointerup = d.onpointercancel = null;
      estado.objeto = { pagina: i, indice: o.indice };
      if (movio) void hacer(() => motor.moverObjeto(i, o.indice, rect)); else if (!elegido) refrescarCapas();
      else if (o.tipo === 'texto') escribirNuevo(v, i, [a, b], o);
      else if (o.tipo === 'nota') void pedirTexto('Nota', 'Cambia el texto. Si lo dejas vacío, la nota se borra.', o.texto, 'area').then(t => { if (t !== null && t !== o.texto) { estado.objeto = null; void hacer(() => motor.editarNota(i, o.indice, t)); } });
    };
  };
  return d;
}
export function borrarElegido() { const o = estado.objeto; if (!o) return false; estado.objeto = null; void hacer(() => motor.borrarObjeto(o.pagina, o.indice)); return true; }

const letraCSS = (l: LineaTexto) => /times|georgia|garamond|cambria|roman|serif/i.test(l.fuente) && !/sans/i.test(l.fuente) ? 'Georgia,serif' : /courier|mono|consol/i.test(l.fuente) ? 'monospace' : 'Arial,sans-serif';
let cerrarEdicion: (() => void) | null = null;
/** Termina la edición abierta, guardándola. Da false si no se pudo guardar y el cuadro sigue abierto. */
export async function terminarEdicion() { const f = cerrarEdicion; cerrarEdicion = null; f?.(); await pendiente; return !cerrarEdicion; }
export const hayEdicion = () => !!cerrarEdicion;
let pendiente: Promise<unknown> = Promise.resolve();

async function editar(v: Vista, i: number, b0: BloqueTexto, l0: LineaTexto, parrafo: boolean) {
  if (await terminarEdicion()) await abrirEditor(v, i, b0, l0, parrafo);
}
let apertura = 0;
async function abrirEditor(v: Vista, i: number, b0: BloqueTexto, l0: LineaTexto, parrafo: boolean, previo?: { texto: string; tam: string; color: string }) {
  const turno = ++apertura; // un doble clic no abre dos cuadros
  // Guardar la edición anterior pudo mover las cosas: se busca de nuevo la misma línea.
  const r0 = parrafo ? b0.rect : l0.rect, t0 = parrafo ? b0.texto : l0.texto, lejos = (r: Rect) => Math.hypot(r[0] - r0[0], r[1] - r0[1]);
  let bs: BloqueTexto[]; try { bs = await motor.textos(i); } catch (e) { return fallo(e); }
  if (turno !== apertura) return;
  const c = bs.flatMap(b => parrafo ? [{ b, l: b.lineas[0], t: b.texto, r: b.rect }] : b.lineas.map(l => ({ b, l, t: l.texto, r: l.rect }))).filter(x => x.t === t0).sort((x, y) => lejos(x.r) - lejos(y.r))[0];
  if (!c) return void avisar('Ese texto acaba de cambiar. Haz clic otra vez sobre él.');
  const { b, l } = c;

  const z = estado.zoom, rect = parrafo ? b.rect : l.rect, original = parrafo ? b.texto : l.texto;
  const t = el('textarea', { className: `escribiendo${parrafo ? ' parrafo' : ''}`, value: original, spellcheck: false });
  t.setAttribute('aria-label', parrafo ? 'Editar párrafo' : 'Editar línea');
  const tam = el('input', { type: 'number', min: 4, max: 200, step: .5, value: l.tam }), color = el('input', { type: 'color', value: rgbAHex(l.color) }), color0 = color.value;
  Object.assign(t.style, { left: `${rect[0] * z}px`, top: `${rect[1] * z}px`, width: `${(rect[2] - rect[0] + (parrafo ? 8 : 0)) * z}px`, height: `${(rect[3] - rect[1]) * (parrafo ? 1.05 : 1) * z + 4}px`, font: `${l.cursiva ? 'italic ' : ''}${l.negrita ? 'bold ' : ''}${l.tam * z}px ${letraCSS(l)}`, color: color0, lineHeight: parrafo ? `${(rect[3] - rect[1]) / b.lineas.length * z}px` : '1.15' });
  const crecer = () => { if (parrafo) { t.style.height = `${Math.max(t.offsetHeight, t.scrollHeight + 6)}px`; } else { t.style.width = '10px'; t.style.width = `${Math.min(Math.max(t.scrollWidth + 12, 40), v.caja.clientWidth - rect[0] * z)}px`; } };
  t.oninput = () => { if (!parrafo && t.value.includes('\n')) t.value = t.value.replace(/\n/g, ' '); crecer(); };
  let fin = false;
  const cerrar = (guardar: boolean) => {
    if (fin) return; fin = true; if (cerrarEdicion === aceptar) cerrarEdicion = null;
    t.remove(); opciones.remove(); $('opciones').hidden = false;
    const nTam = Math.abs(+tam.value - l.tam) > .05 && +tam.value >= 4 ? +tam.value : undefined, nColor = color.value !== color0 ? hexARGB(color.value) : undefined;
    if (!guardar || (t.value === original && !nTam && !nColor)) return opcionesNormales();
    pendiente = hacer(async () => {
      const r = await motor.cambiarTexto({ pagina: i, modo: parrafo ? 'parrafo' : 'linea', id: parrafo ? b.id : l.id, original, nuevo: t.value, tam: nTam, color: nColor });
      if (r.seSale) avisar('El texto quedó más largo que la página. Prueba con el modo «Párrafo completo» o una letra más pequeña.', { error: true });
      else if (r.seMonta) avisar('El texto nuevo quedó encima de otro texto. Revísalo; puedes deshacer.', { error: true });
      else if (r.letraCambiada && !r.letraCambiada.identica) avisar(r.letraCambiada.de === 'escaneado' ? 'Como la página es una foto, usé una letra parecida.' : `El PDF no trae todas las letras de ${r.letraCambiada.de}; usé una parecida (${r.letraCambiada.a}).`);
      return true;
    }).then(bien => bien ? undefined : abrirEditor(v, i, b, l, parrafo, { texto: t.value, tam: tam.value, color: color.value })); // lo escrito no se pierde
  };
  const aceptar = () => cerrar(true);
  t.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') cerrar(false); else if (e.key === 'Enter' && !e.isComposing && (!parrafo || e.metaKey || e.ctrlKey)) { e.preventDefault(); aceptar(); } };
  const opciones = el('div', { id: 'opciones-texto', style: { display: 'contents' } }, el('span', {}, parrafo ? 'Editando el párrafo' : 'Editando la línea'), el('label', {}, 'Tamaño', tam), el('label', {}, 'Color', color),
    el('button', { className: 'btn', onclick: () => cerrar(false) }, 'Cancelar'), el('button', { className: 'btn fuerte', onclick: aceptar }, 'Guardar cambio'));
  { cerrarEdicion = aceptar; v.capa.append(t); $('opciones').replaceChildren(opciones); if (previo) { t.value = previo.texto; tam.value = previo.tam; color.value = previo.color; } crecer(); t.focus({ preventScroll: true }); t.setSelectionRange(t.value.length, t.value.length); }
}

function escribirNuevo(v: Vista, i: number, p: Punto, o?: Objeto, previo?: string) {
  const z = estado.zoom, tam = o?.tam ?? estado.tamTexto, color = o ? rgbAHex(o.color) : estado.colorTexto;
  const t = el('textarea', { className: 'escribiendo', value: previo ?? o?.texto ?? '', style: { left: `${p[0] * z}px`, top: `${p[1] * z}px`, width: '160px', height: `${tam * z * 1.4}px`, font: `${tam * z}px Helvetica,Arial,sans-serif`, color } });
  t.setAttribute('aria-label', 'Texto nuevo');
  const crecer = () => { t.style.width = '60px'; t.style.width = `${Math.min(Math.max(t.scrollWidth + 14, 160), v.caja.clientWidth - p[0] * z)}px`; t.style.height = '10px'; t.style.height = `${t.scrollHeight + 4}px`; };
  t.oninput = crecer;
  let fin = false;
  const cerrar = (guardar: boolean) => {
    if (fin) return; fin = true; if (cerrarEdicion === aceptar) cerrarEdicion = null;
    const w = Math.max(t.offsetWidth / z, 20), h = Math.max(t.offsetHeight / z, tam * 1.5); t.remove();
    if (!guardar || t.value === (o?.texto ?? '')) return;
    const r: Rect = [p[0], p[1], p[0] + w + tam * .5, p[1] + h], texto = t.value.replace(/\s+$/, '');
    if (o && !texto) estado.objeto = null;
    pendiente = hacer(async () => { if (o) await motor.editarTexto(i, o.indice, r, texto, tam, hexARGB(color)); else if (texto) await motor.agregarTexto(i, r, texto, tam, hexARGB(color)); return true; }).then(bien => { if (!bien) escribirNuevo(v, i, p, o, texto); });
  };
  const aceptar = () => cerrar(true);
  t.onblur = aceptar;
  t.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') cerrar(false); };
  const montar = () => { cerrarEdicion = aceptar; v.capa.append(t); crecer(); t.focus(); };
  if (previo !== undefined) montar(); else void terminarEdicion().then(bien => { if (bien) montar(); });
}

function colocacion(c: HTMLElement, i: number) {
  const f = estado.colocar; if (!f) return;
  const sombra = el('div', { className: 'objeto', style: { pointerEvents: 'none', display: 'none' } }, el('img', { src: f.url, alt: '' })); c.append(sombra);
  const { ancho, alto } = estado.info!.paginas[i], w = Math.min(f.ancho, ancho * .8, alto * .8 / f.proporcion), h = w * f.proporcion;
  const rect = (e: PointerEvent | MouseEvent): Rect => { const p = enPagina(c, e), x = Math.max(0, Math.min(ancho - w, p[0] - w / 2)), y = Math.max(0, Math.min(alto - h, p[1] - h / 2)); return [x, y, x + w, y + h]; };
  c.onpointermove = e => { if (!sombra.isConnected) c.append(sombra); sombra.style.display = ''; poner(sombra, rect(e)); };
  c.onpointerleave = () => { sombra.style.display = 'none'; };
  c.onclick = async e => {
    c.onclick = null; estado.colocar = null; const q = rect(e);
    await hacer(() => motor.agregarImagen(i, q, f.png)); const os = await motor.objetos(i);
    estado.objeto = os.length ? { pagina: i, indice: os.at(-1)!.indice } : null; usarHerramienta('mover');
  };
}
function dibujo(c: HTMLElement, i: number) {
  c.onpointerdown = e => {
    c.setPointerCapture(e.pointerId);
    const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), l = document.createElementNS(ns, 'polyline'), ps: Punto[] = [enPagina(c, e)];
    for (const [k, x] of Object.entries({ fill: 'none', stroke: estado.colorDibujo, 'stroke-width': estado.grosor * estado.zoom, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) l.setAttribute(k, String(x));
    s.append(l); c.append(s);
    c.onpointermove = m => { const p = enPagina(c, m), u = ps.at(-1)!; if (Math.hypot(p[0] - u[0], p[1] - u[1]) > .7) { ps.push(p); l.setAttribute('points', ps.map(q => q.map(x => x * estado.zoom).join(',')).join(' ')); } };
    c.onpointerup = c.onpointercancel = () => { c.onpointermove = c.onpointerup = c.onpointercancel = null; void hacer(() => motor.agregarDibujo(i, [ps], hexARGB(estado.colorDibujo), estado.grosor)); };
  };
}
function arrastre(c: HTMLElement, i: number, h: 'marcar' | 'tapar') {
  c.onpointerdown = e => {
    if (e.target !== c) return;
    c.setPointerCapture(e.pointerId); const a = enPagina(c, e); let b = a, ocupado = false, fin = false, trazos: HTMLElement[] = [];
    const caja = (): Rect => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    const pinta = (rs: Rect[]) => { trazos.forEach(t => t.remove()); trazos = rs.map(q => poner(el('div', { className: `trazo${h === 'tapar' ? ' tapa' : ''}` }), q)); c.append(...trazos); };
    c.onpointermove = async m => {
      b = enPagina(c, m); if (h === 'tapar') return pinta([caja()]);
      if (ocupado) return; ocupado = true; try { const rs = await motor.seleccion(i, a, b); if (!fin) pinta(rs); } catch { /* solo es la vista previa */ } ocupado = false;
    };
    c.onpointerup = c.onpointercancel = async () => {
      fin = true; c.onpointermove = c.onpointerup = c.onpointercancel = null; const r = caja();
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 3) return pinta([]);
      if (h === 'tapar') { if (r[2] - r[0] > 2 && r[3] - r[1] > 2) await hacer(() => motor.marcarTapado([{ pagina: i, rects: [r] }])); else pinta([]); }
      else { const ok = await hacer(() => motor.marcarTexto(i, a, b, estado.estiloMarca, hexARGB(estado.colorMarca))); pinta([]); if (ok === false) avisar('Pasa el ratón por encima del texto que quieres marcar.'); }
    };
  };
}
