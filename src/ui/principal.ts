import type { InfoDoc } from '../motor/tipos';
import { estado, type Herramienta } from './estado';
import { aColocar, elegirFirma } from './firma';
import { abrirDoc, FaltaClave, motor } from './motor';
import { leerEscaneadas } from './ocr';
import { armarAcciones, pintarPaginas } from './paginas';
import { $, avisar, bajar, dialogo, el, fallo, pedirTexto } from './util';
import { alCambiar, armar, borrarElegido, hacer, hayEdicion, mostrarHallados, paginaActual, refrescarCapas, terminarEdicion } from './visor';

const HERRAMIENTAS: [Herramienta, string][] = [['mover', 'Mover y llenar'], ['editar', 'Editar texto'], ['texto', 'Agregar texto'], ['firma', 'Firmar'], ['imagen', 'Imagen'], ['marcar', 'Resaltar'], ['dibujar', 'Dibujar'], ['nota', 'Nota'], ['tapar', 'Tapar datos']];
const nav = $('herramientas');
for (const [h, t] of HERRAMIENTAS) nav.append(el('button', { 'data-h': h, onclick: () => void usar(h) }, t));
nav.append(el('button', { onclick: () => void leer() }, 'Leer escaneado'));

async function usar(h: Herramienta) {
  if (!await terminarEdicion()) return;
  if (h === 'firma') { const f = await elegirFirma(); if (!f) return; estado.colocar = f; }
  if (h === 'imagen') { const [f] = await elegirArchivos('image/png,image/jpeg,image/webp', false); if (!f) return; try { estado.colocar = await comoImagen(f); } catch (e) { return fallo(e); } }
  if (h !== 'mover') estado.objeto = null;
  estado.herramienta = h; mostrarOpciones(); refrescarCapas();
}
function mostrarOpciones() {
  for (const b of nav.children) if ((b as HTMLElement).dataset.h) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.h === estado.herramienta));
  const o = $('opciones'), z = (...x: (Node | string)[]) => o.replaceChildren(...x);
  const color = (k: 'colorTexto' | 'colorMarca' | 'colorDibujo') => el('label', {}, 'Color', el('input', { type: 'color', value: estado[k], oninput: (e: Event) => { estado[k] = (e.target as HTMLInputElement).value; } }));
  const botones = <K extends 'modoTexto' | 'estiloMarca'>(k: K, ops: [typeof estado[K], string][]) => el('span', { className: 'grupo' }, ...ops.map(([v, t]) => el('button', { className: 'btn', 'aria-pressed': String(estado[k] === v), onclick: async () => { if (!await terminarEdicion()) return; estado[k] = v; mostrarOpciones(); refrescarCapas(); } }, t)));
  switch (estado.herramienta) {
    case 'mover': return z(estado.info?.tieneFormulario ? 'Llena los campos azules. Para mover lo que agregaste, haz clic y arrastra.' : 'Haz clic en algo que hayas agregado para moverlo, cambiar su tamaño o quitarlo.', buscador());
    case 'editar': return z(botones('modoTexto', [['linea', 'Línea por línea'], ['parrafo', 'Párrafo completo']]), 'Haz clic sobre el texto que quieras cambiar.');
    case 'texto': return z(el('label', {}, 'Tamaño', el('input', { type: 'number', min: 4, max: 200, value: estado.tamTexto, oninput: (e: Event) => { const v = +(e.target as HTMLInputElement).value; if (v >= 4) estado.tamTexto = v; } })), color('colorTexto'), 'Haz clic donde quieras escribir.');
    case 'firma': return z('Haz clic en el lugar donde va tu firma. Después puedes moverla y cambiarle el tamaño.');
    case 'imagen': return z('Haz clic en el lugar donde va la imagen.');
    case 'marcar': return z(botones('estiloMarca', [['Highlight', 'Resaltar'], ['Underline', 'Subrayar'], ['StrikeOut', 'Tachar']]), color('colorMarca'), 'Arrastra por encima del texto.');
    case 'dibujar': return z(color('colorDibujo'), el('label', {}, 'Grosor', el('input', { type: 'range', min: .5, max: 12, step: .5, value: estado.grosor, oninput: (e: Event) => { estado.grosor = +(e.target as HTMLInputElement).value; } })), 'Arrastra para dibujar.');
    case 'nota': return z('Haz clic donde quieras dejar la nota.');
    case 'tapar': {
      const n = estado.info?.tapadosPendientes ?? 0, q = el('input', { type: 'search', placeholder: 'Ej.: número de cédula' }); q.setAttribute('aria-label', 'Texto que quieres tapar');
      const marcar = async () => { try { const h = await motor.buscarTexto(q.value); if (!h.length) return void avisar('No encontré ese texto. Si la página es escaneada, tápalo con un recuadro.'); await hacer(() => motor.marcarTapado(h, true)); avisar(`Marqué ${h.length} ${h.length === 1 ? 'lugar' : 'lugares'}. Falta pulsar «Borrar definitivamente».`); } catch (e) { fallo(e); } };
      q.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') void marcar(); };
      return z('Dibuja un recuadro sobre lo que quieras tapar, o búscalo:', q, el('button', { className: 'btn', onclick: marcar }, 'Marcar todos'), el('button', { className: 'btn peligro', disabled: !n, onclick: () => void aplicarTapados() }, `Borrar definitivamente (${n})`));
    }
  }
}
function buscador() {
  const q = el('input', { type: 'search', placeholder: 'Buscar en el PDF' }); q.setAttribute('aria-label', 'Buscar en el PDF');
  q.onkeydown = async e => { e.stopPropagation(); if (e.key !== 'Enter') return; try { const h = await motor.buscarTexto(q.value); mostrarHallados(h); if (q.value.trim()) avisar(h.length ? `Está ${h.length} ${h.length === 1 ? 'vez' : 'veces'}.` : 'No está en el PDF.'); } catch (x) { fallo(x); } };
  q.oninput = () => { if (!q.value) mostrarHallados([]); };
  return el('span', { style: { marginLeft: 'auto' } }, q);
}
async function aplicarTapados(): Promise<boolean> {
  const ok = await dialogo('¿Borrar lo que está debajo?', [el('p', {}, 'El texto y las partes de fotos que marcaste se eliminan del PDF, no solo se tapan. También se quitan el título, los datos internos y los archivos adjuntos que traiga. Mientras tengas la app abierta puedes deshacer; en el archivo que descargues ya no se podrán recuperar.'), el('p', {}, 'Tu archivo original no cambia. Revisa si el mismo dato aparece en otras páginas.')], [{ texto: 'Borrar definitivamente', clase: 'peligro', valor: () => true }]);
  if (!ok) return false;
  estado.objeto = null; const r = await hacer(() => motor.aplicarTapados());
  if (!r) return false;
  if (r.quedan) avisar(`Borré ${r.zonas === 1 ? '1 zona' : `${r.zonas} zonas`}, pero el mismo texto aparece ${r.quedan} ${r.quedan === 1 ? 'vez' : 'veces'} más en el PDF. Búscalo y márcalo también.`, { error: true, dura: 15000 });
  else avisar(r.zonas === 1 ? 'Borré 1 zona.' : `Borré ${r.zonas} zonas.`);
  return true;
}

// ---------- refrescar ----------
function mostrarInfo(i: InfoDoc) {
  estado.info = i; estado.version++;
  $<HTMLButtonElement>('b-deshacer').disabled = !i.puedeDeshacer; $<HTMLButtonElement>('b-rehacer').disabled = !i.puedeRehacer;
  armar(); pintarPaginas();
}
async function refrescar() { mostrarHalladosNada(); mostrarInfo(await motor.info()); if (!document.getElementById('opciones-texto')) mostrarOpciones(); }
const mostrarHalladosNada = () => mostrarHallados([]);
alCambiar(refrescar, h => void usar(h), () => mostrarOpciones());

// ---------- abrir, unir y guardar ----------
const entrada = $<HTMLInputElement>('archivo');
function elegirArchivos(tipos: string, varios: boolean): Promise<File[]> {
  return new Promise(res => { entrada.accept = tipos; entrada.multiple = varios; entrada.value = ''; entrada.onchange = () => res([...entrada.files!]); entrada.oncancel = () => res([]); entrada.click(); });
}
const TODO = 'application/pdf,image/png,image/jpeg,image/webp';
const esFoto = (f: File) => f.type.startsWith('image/');
async function aPNG(f: File): Promise<Blob> {
  const m = await createImageBitmap(f).catch(() => { throw new Error(`No pude leer la imagen «${f.name}».`); }), e = Math.min(1, 3500 / Math.max(m.width, m.height)), c = el('canvas', { width: Math.round(m.width * e), height: Math.round(m.height * e) });
  c.getContext('2d')!.drawImage(m, 0, 0, c.width, c.height);
  return new Promise((ok, mal) => c.toBlob(b => b ? ok(b) : mal(new Error('No pude convertir la imagen.')), f.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', .92));
}
async function comoImagen(f: File) {
  const b = await aPNG(f), url = await new Promise<string>((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => mal(new Error('No pude leer la imagen.')); r.readAsDataURL(b); });
  return aColocar(url, 240);
}
const bytes = async (f: File) => new Uint8Array(await (esFoto(f) ? await aPNG(f) : f).arrayBuffer());

/** La primera vez se descarga el motor: si tarda, se avisa para que no parezca dañado. */
async function conAviso<T>(p: Promise<T>): Promise<T> {
  let quitar = () => {}; const t = setTimeout(() => { quitar = avisar('Preparando el editor. La primera vez puede tardar un poco…', { fijo: true }); }, 900);
  try { return await p; } finally { clearTimeout(t); quitar(); }
}
async function abrir(f: File) {
  if (!await terminarEdicion()) return;
  if (estado.sucio && !await dialogo('Tienes cambios sin descargar', [el('p', {}, `Si abres otro archivo se pierden los cambios de «${estado.nombre}».`)], [{ texto: 'Abrir de todos modos', clase: 'peligro', valor: () => true }])) return;
  try {
    const d = await bytes(f); let info: InfoDoc | null = null, clave: string | undefined;
    while (!info) try { info = await conAviso(abrirDoc(d, esFoto(f), clave)); } catch (e) {
      if (!(e instanceof FaltaClave)) throw e;
      const c = await pedirTexto('Este PDF tiene clave', e.incorrecta ? 'Esa clave no es correcta. Inténtalo otra vez.' : 'Escríbela para abrirlo.', '', 'password'); if (c === null) return; clave = c;
    }
    // Los campos del archivo anterior no pueden quedarse en pantalla.
    document.querySelectorAll<HTMLElement>('.capa .campo').forEach(x => { x.onchange = null; x.remove(); });
    Object.assign(estado, { nombre: f.name, sucio: false, objeto: null, herramienta: 'mover', elegidas: new Set<number>() });
    document.body.classList.add('abierto'); $('nombre').textContent = f.name; document.title = `${f.name} – Editor PDF`;
    ajustar(info); mostrarHalladosNada(); mostrarInfo(info); mostrarOpciones(); $('visor').scrollTop = 0;
    if (info.tieneFirmaDigital) avisar('Este PDF tiene una firma digital con certificado. Si lo cambias, esa firma deja de ser válida.', { error: true, dura: 12000 });
    if (info.teniaClave) avisar('El PDF que descargues quedará sin clave.', { dura: 8000 });
    const fotos = await motor.necesitaLectura();
    if (fotos.length) avisar(`${fotos.length === 1 ? 'Hay 1 página escaneada' : `Hay ${fotos.length} páginas escaneadas`}: su texto es una foto.`, { boton: 'Leer el texto', alPulsar: () => void leer(), dura: 15000 });
  } catch (e) { fallo(e); }
}
function ajustar(i: InfoDoc) { estado.zoom = Math.max(.4, Math.min(1.3, ($('visor').clientWidth - 50) / Math.max(...i.paginas.map(p => p.ancho)))); mostrarZoom(); }
const mostrarZoom = () => { $('zoom').textContent = `${Math.round(estado.zoom * 100)} %`; };
function zoom(f: number) { if (!estado.info) return; void terminarEdicion().then(bien => { if (!bien) return; const p = paginaActual(), v = $('visor'), r = v.scrollTop / v.scrollHeight; estado.zoom = Math.max(.25, Math.min(4, estado.zoom * f)); mostrarZoom(); armar(); v.scrollTop = r * v.scrollHeight; void p; }); }

async function unir(archivos?: File[]) {
  const fs = archivos ?? await elegirArchivos(TODO, true); if (!fs.length) return;
  if (!await terminarEdicion()) return;
  try {
    const lista: { datos: Uint8Array; esImagen: boolean; clave?: string }[] = [];
    for (const f of fs) lista.push({ datos: await bytes(f), esImagen: esFoto(f) });
    const s = [...estado.elegidas], en = s.length ? Math.max(...s) + 1 : estado.info!.paginas.length;
    estado.objeto = null; const n = await hacer(async () => { try { return await motor.unir(lista, en); } catch (e) { throw e instanceof FaltaClave ? new Error('Uno de esos PDF tiene clave. Ábrelo primero solo, descárgalo sin clave y vuelve a unirlo.') : e; } });
    if (n) avisar(`${n === 1 ? 'Entró 1 página' : `Entraron ${n} páginas`} después de la página ${en}.`);
  } catch (e) { fallo(e); }
}
/** Nada se descarga con datos marcados que todavía se pueden leer. */
async function sinTapadosPendientes(): Promise<boolean> {
  if (estado.info!.tapadosPendientes) {
    const r = await dialogo<'borrar'>('Hay datos marcados que siguen en el PDF', [el('p', {}, `Marcaste ${estado.info!.tapadosPendientes} ${estado.info!.tapadosPendientes === 1 ? 'zona' : 'zonas'} para tapar, pero todavía no se han borrado. Si descargas así, cualquiera podría leer esos datos.`)], [{ texto: 'Borrarlos ahora', clase: 'fuerte', valor: () => 'borrar' }]);
    if (r !== 'borrar' || !await aplicarTapados()) return false;
  }
  return true;
}
async function guardar() {
  if (!await terminarEdicion() || !await sinTapadosPendientes()) return;
  const nombre = el('input', { type: 'text', value: estado.nombre.replace(/\.\w+$/, '').replace(/ editado$/, '') + ' editado' }), fijo = el('input', { type: 'checkbox', checked: true });
  const r = await dialogo('Descargar PDF', [el('label', {}, 'Nombre del archivo', nombre), el('label', { className: 'fila' }, fijo, 'Dejar fijas la firma y las marcas, para que nadie las mueva')], [{ texto: 'Descargar', clase: 'fuerte', valor: () => nombre.value.trim() ? { n: nombre.value.trim().replace(/[/\\:]/g, '-').replace(/\.pdf$/i, ''), f: fijo.checked } : undefined }], () => nombre.select());
  if (!r) return;
  try { bajar(await motor.guardar(r.f), r.n + '.pdf'); estado.sucio = false; avisar('Listo: está en tu carpeta de Descargas. El original quedó igual.'); } catch (e) { fallo(e); }
}
async function leer() {
  if (!await terminarEdicion()) return;
  try {
    let ps = await motor.necesitaLectura();
    if (!ps.length) {
      const p = paginaActual();
      if (!await dialogo('No detecté páginas escaneadas', [el('p', {}, `El texto parece normal y ya se puede editar. Si la página ${p + 1}, que es la que estás viendo, tiene texto dentro de una foto, puedo leerla de todos modos.`)], [{ texto: `Leer la página ${p + 1}`, clase: 'fuerte', valor: () => true }])) return;
      ps = [p];
    }
    await leerEscaneadas(ps, async () => { estado.sucio = true; await refrescar(); }); await usar('editar');
  } catch (e) { fallo(e); }
}
const volver = async (cual: 'deshacer' | 'rehacer') => { if (!await terminarEdicion()) return; estado.objeto = null; estado.elegidas.clear(); await hacer(() => motor[cual]()); };

armarAcciones(() => void unir(), sinTapadosPendientes);
for (const b of ['b-abrir', 'b-inicio']) $(b).onclick = async () => { const [f] = await elegirArchivos(TODO, false); if (f) await abrir(f); };
$('b-guardar').onclick = () => void guardar(); $('b-deshacer').onclick = () => void volver('deshacer'); $('b-rehacer').onclick = () => void volver('rehacer');
$('b-mas').onclick = () => zoom(1.2); $('b-menos').onclick = () => zoom(1 / 1.2);
addEventListener('keydown', e => {
  if (!estado.info || document.querySelector('dialog[open]')) return;
  const escribe = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName), m = e.metaKey || e.ctrlKey;
  if (m && e.key.toLowerCase() === 's') { e.preventDefault(); void guardar(); }
  else if (escribe) return;
  else if (m && e.key.toLowerCase() === 'z') { e.preventDefault(); void volver(e.shiftKey ? 'rehacer' : 'deshacer'); }
  else if ((e.key === 'Backspace' || e.key === 'Delete') && borrarElegido()) e.preventDefault();
  else if (e.key === 'Escape') void usar('mover');
});
const traeArchivos = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
addEventListener('dragover', e => { if (traeArchivos(e)) { e.preventDefault(); document.body.classList.add('soltar'); } });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('soltar'); });
addEventListener('drop', async e => {
  document.body.classList.remove('soltar'); if (!traeArchivos(e)) return; e.preventDefault();
  if (document.querySelector('dialog[open]')) return void avisar('Termina primero lo que está en pantalla.');
  const fs = [...e.dataTransfer!.files].filter(f => f.type === 'application/pdf' || esFoto(f)); if (!fs.length) return void avisar('Solo puedo abrir PDF y fotos.', { error: true });
  if (!estado.info) { await abrir(fs[0]); if (fs.length > 1 && estado.info) await unir(fs.slice(1)); return; }
  const r = await dialogo<'abrir' | 'unir'>('¿Qué hago con este archivo?', [el('p', {}, fs.map(f => f.name).join(', '))], [{ texto: 'Abrirlo aparte', valor: () => 'abrir' }, { texto: 'Unirlo al PDF actual', clase: 'fuerte', valor: () => 'unir' }]);
  if (r === 'abrir') await abrir(fs[0]); else if (r === 'unir') await unir(fs);
});
addEventListener('beforeunload', e => { if (estado.sucio || hayEdicion()) e.preventDefault(); });
