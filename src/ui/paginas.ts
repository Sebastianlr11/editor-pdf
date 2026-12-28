import { zipSync } from 'fflate';
import { estado } from './estado';
import { motor } from './motor';
import { hacer as cambiar, irA, refrescarCapas, terminarEdicion } from './visor';
import { $, avisar, bajar, dialogo, el, fallo, leerRango } from './util';

const elegidas = () => [...estado.elegidas].sort((a, b) => a - b);
/** Al mover páginas, lo que estaba elegido dentro de una página deja de estarlo. */
const hacer = async <T>(f: () => Promise<T>) => { if (!await terminarEdicion()) return undefined; estado.objeto = null; return cambiar(f); };
let permiso: () => Promise<boolean> = async () => true;
let ancla = 0, version = -1;
const ojo = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { ojo.unobserve(e.target); void miniatura(e.target as HTMLElement); } }, { root: $('miniaturas'), rootMargin: '300px' });
async function miniatura(li: HTMLElement) {
  const i = +li.dataset.i!, v = estado.version, c = li.querySelector('canvas')!, p = estado.info?.paginas[i]; if (!p) return;
  try { const r = await motor.dibujar(i, 130 / Math.max(p.ancho, p.alto * .75) * Math.min(2, devicePixelRatio)); if (v !== estado.version) return; c.width = r.ancho; c.height = r.alto; c.getContext('2d')!.putImageData(new ImageData(r.datos, r.ancho, r.alto), 0, 0); } catch { /* la página cambió mientras se dibujaba */ }
}
export function pintarPaginas() {
  const n = estado.info!.paginas.length, lista = $('miniaturas');
  for (const i of [...estado.elegidas]) if (i >= n) estado.elegidas.delete(i);
  if (version !== estado.version) {
    version = estado.version; ojo.disconnect(); const y = lista.scrollTop;
    const viejas = [...lista.querySelectorAll('canvas')];
    lista.replaceChildren(...estado.info!.paginas.map((p, i) => {
      const e = 130 / Math.max(p.ancho, p.alto * .75), c = viejas[i] ?? el('canvas'); c.style.width = `${p.ancho * e}px`; c.style.height = `${p.alto * e}px`;
      const li = el('li', { draggable: true, tabIndex: 0, role: 'option', 'data-i': i }, c, `Página ${i + 1}`);
      li.onclick = ev => elegir(i, ev); li.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); elegir(i, ev); } };
      arrastrable(li, i); ojo.observe(li); return li;
    })); lista.scrollTop = y;
  }
  [...lista.children].forEach((li, i) => li.setAttribute('aria-selected', String(estado.elegidas.has(i))));
  for (const b of $('acciones').querySelectorAll<HTMLButtonElement>('[data-sel]')) b.disabled = !estado.elegidas.size;
}
function elegir(i: number, e: MouseEvent | KeyboardEvent) {
  if (e.shiftKey) { estado.elegidas.clear(); for (let k = Math.min(ancla, i); k <= Math.max(ancla, i); k++) estado.elegidas.add(k); }
  else if (e.metaKey || e.ctrlKey) { if (!estado.elegidas.delete(i)) estado.elegidas.add(i); ancla = i; }
  else { estado.elegidas = new Set([i]); ancla = i; irA(i); }
  if (estado.objeto) { estado.objeto = null; refrescarCapas(); }
  pintarPaginas();
}
function arrastrable(li: HTMLElement, i: number) {
  const limpiar = () => document.querySelectorAll('.antes,.despues').forEach(x => x.classList.remove('antes', 'despues'));
  li.ondragstart = e => { if (!estado.elegidas.has(i)) { estado.elegidas = new Set([i]); pintarPaginas(); } e.dataTransfer!.setData('text/x-pagina', '1'); e.dataTransfer!.effectAllowed = 'move'; };
  const abajo = (e: DragEvent) => { const r = li.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };
  li.ondragover = e => { if (!e.dataTransfer!.types.includes('text/x-pagina')) return; e.preventDefault(); limpiar(); li.classList.add(abajo(e) ? 'despues' : 'antes'); };
  li.ondragleave = limpiar; li.ondragend = limpiar;
  li.ondrop = e => {
    if (!e.dataTransfer!.types.includes('text/x-pagina')) return;
    e.preventDefault(); e.stopPropagation(); limpiar();
    const mov = elegidas(), en = i + (abajo(e) ? 1 : 0), resto = [...estado.info!.paginas.keys()], antes = resto.filter(x => x < en && !mov.includes(x)), despues = resto.filter(x => x >= en && !mov.includes(x)), orden = [...antes, ...mov, ...despues];
    if (orden.every((x, k) => x === k)) return;
    void hacer(async () => { await motor.ordenar(orden); estado.elegidas = new Set(mov.map((_, k) => antes.length + k)); });
  };
}
async function separar() {
  if (!await terminarEdicion() || !await permiso()) return;
  const n = estado.info!.paginas.length, sel = elegidas(), base = estado.nombre.replace(/\.\w+$/, '');
  const modo = (v: string, marcado: boolean) => el('input', { type: 'radio', name: 'modo', value: v, checked: marcado });
  const cada = el('input', { type: 'number', min: 1, max: n, value: 2 }), rango = el('input', { type: 'text', placeholder: '1-3; 4-6' });
  const rs = [modo('sel', sel.length > 0), modo('una', !sel.length), modo('cada', false), modo('rangos', false)]; rs[0].disabled = !sel.length;
  cada.onfocus = () => { rs[2].checked = true; }; rango.onfocus = () => { rs[3].checked = true; };
  const grupos = await dialogo<number[][]>('Separar páginas', [
    el('p', {}, 'Se descargan archivos nuevos. El PDF que tienes abierto no cambia.'),
    el('label', { className: 'fila' }, rs[0], sel.length ? `Las páginas elegidas (${sel.map(x => x + 1).join(', ')}) en un solo PDF` : 'Las páginas elegidas (no has elegido ninguna)'),
    el('label', { className: 'fila' }, rs[1], 'Cada página en su propio PDF'),
    el('label', { className: 'fila' }, rs[2], 'Un PDF cada', cada, 'páginas'),
    el('label', { className: 'fila' }, rs[3], 'Estos grupos:', rango, 'separados por punto y coma'),
  ], [{ texto: 'Separar', clase: 'fuerte', valor: () => {
    try {
      const m = rs.find(r => r.checked)!.value, todas = [...Array(n).keys()];
      if (m === 'sel') return [sel];
      if (m === 'una') return todas.map(x => [x]);
      if (m === 'cada') { const k = Math.max(1, Math.floor(+cada.value) || 1); return todas.filter(x => x % k === 0).map(x => todas.slice(x, x + k)); }
      return rango.value.split(';').filter(x => x.trim()).map(x => leerRango(x, n)).concat(rango.value.trim() ? [] : [leerRango('', n)]);
    } catch (e) { fallo(e); return undefined; }
  } }]);
  if (!grupos) return;
  try {
    const nombre = (g: number[]) => `${base} - ${g.length === 1 ? `página ${g[0] + 1}` : `páginas ${g[0] + 1} a ${g.at(-1)! + 1}`}`;
    if (grupos.length === 1) bajar(await motor.extraer(grupos[0]), nombre(grupos[0]) + '.pdf');
    else { const z: Record<string, Uint8Array> = {}; for (const [k, g] of grupos.entries()) z[`${String(k + 1).padStart(3, '0')} ${nombre(g)}.pdf`] = await motor.extraer(g); bajar(zipSync(z, { level: 0 }), `${base} - separado.zip`, 'application/zip'); }
    avisar(grupos.length === 1 ? 'Listo: se descargó el PDF nuevo.' : `Listo: ${grupos.length} archivos dentro de una carpeta comprimida (.zip).`);
  } catch (e) { fallo(e); }
}
export function armarAcciones(unir: () => void, sinTapadosPendientes: () => Promise<boolean>) {
  permiso = sinTapadosPendientes;
  const b = (t: string, f: () => void, sel = false, ancho = false) => el('button', { className: `btn${ancho ? ' ancho' : ''}`, onclick: f, ...(sel ? { 'data-sel': '1' } : {}) }, t);
  $('acciones').append(
    b('Unir otro archivo', unir, false, true), b('Separar', separar), b('Pág. blanca', () => { const s = elegidas(), en = s.length ? s.at(-1)! + 1 : estado.info!.paginas.length; void hacer(() => motor.paginaBlanca(en)); }),
    b('Girar', () => { const s = elegidas(); void hacer(() => motor.girar(s, 90)); }, true), b('Duplicar', () => { const s = elegidas(); void hacer(async () => { for (const i of [...s].reverse()) await motor.duplicar(i); estado.elegidas = new Set(s.map((x, k) => x + k)); }); }, true),
    b('Quitar páginas', () => {
      const s = elegidas(), resto = [...estado.info!.paginas.keys()].filter(i => !s.includes(i));
      if (!resto.length) return void avisar('El PDF tiene que quedar con al menos una página.', { error: true });
      void hacer(async () => { await motor.ordenar(resto); estado.elegidas.clear(); return true; }).then(bien => bien && avisar(s.length === 1 ? 'Quité 1 página.' : `Quité ${s.length} páginas.`, { boton: 'Deshacer', alPulsar: () => void hacer(() => motor.deshacer()) }));
    }, true, true));
}
