import * as mupdf from 'mupdf';
import type { BloqueTexto, BuscadorLetras, CambioTexto, Campo, EstiloMarca, InfoDoc, Objeto, LineaOCR, Punto, Rect, ResultadoTexto, RGB, TipoObjeto } from './tipos';
import { cambiarTexto, describir, franja, leer, ponerTextoReconocido } from './texto';

export class ClaveNecesaria extends Error { constructor(public incorrecta: boolean) { super(incorrecta ? 'La clave no es correcta.' : 'Este PDF tiene clave.'); this.name = 'ClaveNecesaria'; } }

const RAPIDO = 'encrypt=none';
const FINAL = 'encrypt=none,garbage=deduplicate,compress=yes';
const MAX_PASOS = 30, MAX_BYTES = 600e6;

const TIPOS: Record<string, TipoObjeto> = {
  FreeText: 'texto', Stamp: 'imagen', Ink: 'dibujo', Highlight: 'resaltado', Underline: 'resaltado', StrikeOut: 'resaltado', Text: 'nota', Redact: 'tapado',
};
const toca = (a: Rect, b: Rect) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const cajaDe = (q: mupdf.Quad): Rect => [Math.min(q[0], q[4]), Math.min(q[1], q[3]), Math.max(q[2], q[6]), Math.max(q[5], q[7])];

export function abrirPDF(datos: Uint8Array, clave?: string): { doc: mupdf.PDFDocument; teniaClave: boolean } {
  let d: mupdf.Document;
  try { d = mupdf.Document.openDocument(datos, 'application/pdf'); } catch { throw new Error('No pude abrir el archivo. Puede estar dañado o no ser un PDF.'); }
  const teniaClave = d.needsPassword();
  if (teniaClave && !(clave !== undefined && d.authenticatePassword(clave))) throw new ClaveNecesaria(clave !== undefined);
  const doc = d.asPDF();
  if (!doc || !doc.countPages()) throw new Error('El archivo no es un PDF válido.');
  return { doc, teniaClave };
}

/** Separa color y transparencia, para que una firma no salga con fondo negro. */
function imagenConTransparencia(datos: Uint8Array, giro = 0): mupdf.Image {
  const img = new mupdf.Image(datos), pix = img.toPixmap();
  if (!pix.getAlpha() && !giro) return img;
  const alfa = !!pix.getAlpha(), w = pix.getWidth(), h = pix.getHeight(), s = pix.getStride(), px = pix.getPixels(), n = Math.round(s / w), tono = n - (alfa ? 1 : 0) >= 3;
  // La imagen se gira al revés que la página, para que en pantalla quede derecha.
  const [W, H] = giro % 180 ? [h, w] : [w, h];
  const origen = (x: number, y: number) => giro === 90 ? [w - 1 - y, x] : giro === 180 ? [w - 1 - x, h - 1 - y] : giro === 270 ? [y, h - 1 - x] : [x, y];
  const color = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, W, H], false), mascara = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, W, H], false);
  const src = px.slice(), cp = color.getPixels(), cs = color.getStride(), mp = mascara.getPixels(), ms = mascara.getStride();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [ox, oy] = origen(x, y), i = oy * s + ox * n, a = alfa ? src[i + n - 1] : 255;
    for (let k = 0; k < 3; k++) cp[y * cs + x * 3 + k] = a ? Math.min(255, (src[i + (tono ? k : 0)] * 255) / a) : 255;
    mp[y * ms + x] = a;
  }
  return new mupdf.Image(color, new mupdf.Image(mascara));
}

/** Convierte una foto en una página tamaño carta (o A4 según proporción), sin deformarla. */
export function imagenAPDF(datos: Uint8Array): mupdf.PDFDocument {
  const img = imagenConTransparencia(datos), w = img.getWidth(), h = img.getHeight();
  const doc = new mupdf.PDFDocument(), [W, H] = w > h ? [792, 612] : [612, 792];
  const e = Math.min(W / w, H / h), iw = w * e, ih = h * e;
  const p = doc.addPage([0, 0, W, H], 0, { XObject: { Im: doc.addImage(img) } }, `q ${iw} 0 0 ${ih} ${(W - iw) / 2} ${(H - ih) / 2} cm /Im Do Q`);
  doc.insertPage(-1, p);
  return doc;
}

const giroDe = (pagina: mupdf.PDFObject) => { const r = pagina.getInheritable('Rotate'); return (((r.isNumber() ? r.asNumber() : 0) % 360) + 360) % 360; };
const opcionesDe = (w: mupdf.PDFWidget) => { const cod = w.getOptions(true); return w.getOptions(false).map((nombre, i) => ({ nombre, valor: cod[i] ?? nombre })); };

/** Caja donde el texto cabe completo, sin salirse de la página. */
function cajaTexto(page: mupdf.PDFPage, r: Rect, texto: string, tam: number): Rect {
  const f = new mupdf.Font('Helvetica'), [, , W, H] = page.getBounds(), ancho = (t: string) => [...t].reduce((s, c) => s + f.advanceGlyph(f.encodeCharacter(c)), 0) * tam;
  const parrafos = texto.split('\n'), w = Math.min(Math.max(...parrafos.map(ancho)) * 1.03 + 10, W - 8), x = Math.max(4, Math.min(r[0], W - w - 4));
  let lineas = 0;
  for (const p of parrafos) { let a = 0; lineas++; for (const t of p.split(/(?<= )/)) { const k = ancho(t); if (a && a + k > w - 10) { lineas++; a = 0; } a += k; while (a > w - 10) { lineas++; a -= w - 10; } } }
  const h = lineas * tam * 1.25 + 8, y = Math.max(4, Math.min(r[1], H - h - 4));
  return [x, y, x + w, y + h];
}

/** Un campo puede repetirse en varias páginas: se borra el valor y lo que se ve en todas. */
function limpiarCampo(w: mupdf.PDFObject) {
  let campo = w; while (campo.get('T').isNull() && campo.get('Parent').isDictionary()) campo = campo.get('Parent');
  const limpiar = (o: mupdf.PDFObject) => { for (const k of ['V', 'DV', 'RV', 'AP', 'I']) o.delete(k); const h = o.get('Kids'); if (h.isArray()) h.forEach(x => { if (x.get('T').isNull()) limpiar(x); }); };
  limpiar(campo);
}

/** Copia las capas del otro PDF y cuáles están apagadas, para que lo oculto siga oculto. */
function copiarCapas(dst: mupdf.PDFDocument, src: mupdf.PDFDocument, mapa: mupdf.PDFGraftMap) {
  const o = src.getTrailer().get('Root', 'OCProperties'); if (!o.isDictionary() || !o.get('OCGs').isArray()) return;
  const raiz = dst.getTrailer().get('Root');
  if (!raiz.get('OCProperties').isDictionary()) raiz.put('OCProperties', dst.addObject({ OCGs: [], D: { ON: [], OFF: [], Order: [] } }));
  const p = raiz.get('OCProperties'); if (!p.get('OCGs').isArray()) p.put('OCGs', dst.newArray()); if (!p.get('D').isDictionary()) p.put('D', dst.newDictionary());
  const d = p.get('D'), lista = (k: string) => { if (!d.get(k).isArray()) d.put(k, dst.newArray()); return d.get(k); };
  const ids = (k: string) => { const s = new Set<number>(), a = o.get('D', k); if (a.isArray()) a.forEach(x => { if (x.isIndirect()) s.add(x.asIndirect()); }); return s; };
  const on = ids('ON'), off = ids('OFF'), base = o.get('D', 'BaseState'), apagadas = base.isName() && base.asName() === 'OFF';
  o.get('OCGs').forEach(g => {
    if (!g.isIndirect()) return;
    const n = mapa.graftObject(g), id = g.asIndirect(); p.get('OCGs').push(n); lista('Order').push(n);
    lista(off.has(id) || (apagadas && !on.has(id)) ? 'OFF' : 'ON').push(n);
  });
}

const helvetica = () => new mupdf.Font('Helvetica');
function comprobarLetras(texto: string) {
  const f = helvetica(), no = [...new Set([...texto].filter(c => c.trim() && !(f.encodeCharacter(c.codePointAt(0)!) > 0)))];
  if (no.length) throw new Error(`No tengo una letra que pueda escribir: ${no.join(' ')}`);
}

/** Fondos y marcos rectos que se ven en la página, para volver a ponerlos si al borrar una firma se van también. */
interface Fondo { caja: Rect; ops: string }
function fondosDe(page: mupdf.PDFPage): Fondo[] {
  const r: Fondo[] = [], inv = mupdf.Matrix.invert(page.getTransform()), n = (v: number) => v.toFixed(3), recortes: Rect[] = [];
  const rgb = (c: number[]) => (c.length === 1 ? [c[0], c[0], c[0]] : c.length === 4 ? [0, 1, 2].map(i => (1 - c[i]) * (1 - c[3])) : c.slice(0, 3)).map(n).join(' ');
  const mirar = (path: mupdf.Path, ctm: mupdf.Matrix, color: number[], alfa: number, trazo: mupdf.StrokeState | null) => {
    if (alfa < 0.999) return;
    let recto = true, u: Punto = [0, 0], d = ''; const m = mupdf.Matrix.concat(ctm, inv), p = (x: number, y: number) => `${n(x * m[0] + y * m[2] + m[4])} ${n(x * m[1] + y * m[3] + m[5])}`;
    path.walk({ moveTo(x, y) { u = [x, y]; d += `${p(x, y)} m `; }, lineTo(x, y) { if (Math.abs(x - u[0]) > 0.01 && Math.abs(y - u[1]) > 0.01) recto = false; u = [x, y]; d += `${p(x, y)} l `; }, curveTo() { recto = false; }, closePath() { d += 'h '; } });
    if (!recto) return;
    const c = recortes.at(-1), w = c ? mupdf.Rect.transform(c, inv) : null, corte = w ? `${n(w[0])} ${n(w[1])} ${n(w[2] - w[0])} ${n(w[3] - w[1])} re W n ` : '';
    r.push({ caja: path.getBounds(trazo as mupdf.StrokeState, ctm), ops: `q ${corte}${trazo ? `${n(trazo.getLineWidth() * Math.hypot(m[0], m[1]))} w ${rgb(color)} RG ${d}S` : `${rgb(color)} rg ${d}f`} Q\n` });
  };
  const entra = (b: Rect) => { const a = recortes.at(-1); recortes.push(a ? [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])] : b); }, igual = () => { recortes.push(recortes.at(-1) ?? page.getBounds()); };
  const dev = new mupdf.Device({
    fillPath: (p, _e, ctm, _cs, color, alfa) => mirar(p, ctm, color, alfa, null), strokePath: (p, t, ctm, _cs, color, alfa) => mirar(p, ctm, color, alfa, t),
    clipPath: (p, _e, ctm) => entra(p.getBounds(null as unknown as mupdf.StrokeState, ctm)), clipStrokePath: igual, clipText: igual, clipStrokeText: igual, clipImageMask: igual, popClip: () => { recortes.pop(); },
  });
  page.runPageContents(dev, mupdf.Matrix.identity); dev.close();
  return r;
}

const hayCapasApagadas = (doc: mupdf.PDFDocument) => { const d = doc.getTrailer().get('Root', 'OCProperties', 'D'); if (!d.isDictionary()) return false; const off = d.get('OFF'), b = d.get('BaseState'); return (off.isArray() && off.length > 0) || (b.isName() && b.asName() !== 'ON'); };
/** Enciende todas las capas y devuelve cómo estaban, para dejarlas igual después. */
function encenderCapas(doc: mupdf.PDFDocument) {
  const p = doc.getTrailer().get('Root', 'OCProperties'); p.put('EdD', p.get('D')); p.put('D', { ON: [], OFF: [] });
}
function restaurarCapas(doc: mupdf.PDFDocument) { const p = doc.getTrailer().get('Root', 'OCProperties'); p.put('D', p.get('EdD')); p.delete('EdD'); }

/** Dónde hay trazos que no son un simple fondo o borde de tabla: podrían ser una firma. */
function trazosDe(page: mupdf.PDFPage): Rect[] {
  const r: Rect[] = [];
  const mirar = (path: mupdf.Path, trazo: mupdf.StrokeState | null, ctm: mupdf.Matrix) => {
    let recto = true, u: Punto = [0, 0];
    path.walk({ moveTo(x, y) { u = [x, y]; }, lineTo(x, y) { if (Math.abs(x - u[0]) > 0.01 && Math.abs(y - u[1]) > 0.01) recto = false; u = [x, y]; }, curveTo() { recto = false; } });
    if (!recto) r.push(path.getBounds(trazo as mupdf.StrokeState, ctm));
  };
  const dev = new mupdf.Device({ fillPath: (p, _e, ctm) => mirar(p, null, ctm), strokePath: (p, t, ctm) => mirar(p, t, ctm) });
  page.runPageContents(dev, mupdf.Matrix.identity); dev.close();
  return r;
}

/** Reordena o quita páginas conservando el formulario (el motor lo descarta). */
function reordenar(doc: mupdf.PDFDocument, orden: number[], conAdjuntos: boolean) {
  const raiz = doc.getTrailer().get('Root'), form = raiz.get('AcroForm');
  const campos: mupdf.PDFObject[] = [];
  if (form.isDictionary() && form.get('Fields').isArray()) form.get('Fields').forEach(f => { campos.push(f); });
  const adjuntos = raiz.get('Names', 'EmbeddedFiles'), af = raiz.get('AF');
  doc.rearrangePages(orden);
  if (conAdjuntos) {
    if (!adjuntos.isNull()) { if (!raiz.get('Names').isDictionary()) raiz.put('Names', doc.newDictionary()); raiz.get('Names').put('EmbeddedFiles', adjuntos); }
    if (!af.isNull()) raiz.put('AF', af);
  } else { raiz.get('Names').isDictionary() && raiz.get('Names').delete('EmbeddedFiles'); raiz.delete('AF'); }
  if (!form.isDictionary()) return;
  const quedan = new Set<number>();
  for (let i = 0; i < doc.countPages(); i++) { const as = doc.findPage(i).get('Annots'); if (as.isArray()) as.forEach(a => { if (a.isIndirect()) quedan.add(a.asIndirect()); }); }
  // Solo siguen los campos que todavía están en alguna página.
  const podar = (c: mupdf.PDFObject): boolean => {
    const hijos = c.get('Kids');
    if (!hijos.isArray()) return !c.isIndirect() || quedan.has(c.asIndirect());
    const nuevos = doc.newArray(); let n = 0;
    hijos.forEach(h => { if (podar(h)) { nuevos.push(h); n++; } });
    c.put('Kids', nuevos); return n > 0;
  };
  const fields = doc.newArray(); let n = 0;
  for (const c of campos) if (podar(c)) { fields.push(c); n++; }
  if (!n) return;
  form.put('Fields', fields); raiz.put('AcroForm', form);
}

export class Documento {
  private atras: Uint8Array[] = [];
  private adelante: Uint8Array[] = [];
  private constructor(private doc: mupdf.PDFDocument, private teniaClave: boolean, public buscar: BuscadorLetras | null) {}

  static abrir(datos: Uint8Array, clave?: string, buscar: BuscadorLetras | null = null) {
    const { doc, teniaClave } = abrirPDF(datos, clave);
    return new Documento(doc, teniaClave, buscar);
  }
  static deImagen(datos: Uint8Array, buscar: BuscadorLetras | null = null) { return new Documento(imagenAPDF(datos), false, buscar); }

  // ---------- estado y deshacer ----------
  private foto() { return this.doc.saveToBuffer(RAPIDO).asUint8Array().slice(); }
  private cargar(b: Uint8Array) { const viejo = this.doc; this.doc = abrirPDF(b).doc; viejo.destroy(); }
  private paso<T>(f: () => T): T {
    const antes = this.foto();
    try { const r = f(); this.anotar(antes); return r; } catch (e) { this.cargar(antes); throw e; }
  }
  private anotar(antes: Uint8Array) {
    this.atras.push(antes); this.adelante = [];
    let total = this.atras.reduce((s, x) => s + x.length, 0);
    while (this.atras.length > MAX_PASOS || (total > MAX_BYTES && this.atras.length > 1)) total -= this.atras.shift()!.length;
  }
  deshacer() { const b = this.atras.pop(); if (b) { this.adelante.push(this.foto()); this.cargar(b); } }
  rehacer() { const b = this.adelante.pop(); if (b) { this.atras.push(this.foto()); this.cargar(b); } }

  info(): InfoDoc {
    const n = this.doc.countPages(), paginas = [];
    let tapados = 0, form = false, firma = false;
    for (let i = 0; i < n; i++) {
      const p = this.doc.loadPage(i), b = p.getBounds();
      paginas.push({ ancho: b[2] - b[0], alto: b[3] - b[1] });
      for (const a of p.getAnnotations()) if (a.getType() === 'Redact') tapados++;
      for (const w of p.getWidgets()) { form = true; if (w.getFieldType() === 'signature' && !w.getObject().getInheritable('V').isNull()) firma = true; }
    }
    return { paginas, tieneFormulario: form, tieneFirmaDigital: firma, teniaClave: this.teniaClave, puedeDeshacer: !!this.atras.length, puedeRehacer: !!this.adelante.length, tapadosPendientes: tapados };
  }

  dibujar(pagina: number, escala: number): { ancho: number; alto: number; datos: Uint8ClampedArray<ArrayBuffer> } {
    const pix = this.doc.loadPage(pagina).toPixmap(mupdf.Matrix.scale(escala, escala), mupdf.ColorSpace.DeviceRGB, true, true);
    // Fondo blanco: el lienzo recibe la página ya opaca.
    const px = pix.getPixels(), ancho = pix.getWidth(), alto = pix.getHeight(), datos = new Uint8ClampedArray(ancho * alto * 4);
    for (let i = 0; i < datos.length; i += 4) { const f = 255 - px[i + 3]; datos[i] = px[i] + f; datos[i + 1] = px[i + 1] + f; datos[i + 2] = px[i + 2] + f; datos[i + 3] = 255; }
    pix.destroy();
    return { ancho, alto, datos };
  }
  dibujarPNG(pagina: number, escala: number): Uint8Array {
    const pix = this.doc.loadPage(pagina).toPixmap(mupdf.Matrix.scale(escala, escala), mupdf.ColorSpace.DeviceGray, false, false);
    const b = pix.asPNG().slice(); pix.destroy(); return b;
  }

  // ---------- texto original ----------
  textos(pagina: number): BloqueTexto[] { return describir(leer(this.doc.loadPage(pagina))); }
  async cambiarTexto(c: CambioTexto): Promise<ResultadoTexto> {
    const antes = this.foto();
    if (hayCapasApagadas(this.doc)) this.sinTextoOculto(c);
    try { const r = await cambiarTexto(this.doc, this.doc.loadPage(c.pagina), c, this.buscar); this.anotar(antes); this.cargar(this.foto()); return r; }
    catch (e) { this.cargar(antes); throw e; }
  }
  /** Cambiar una línea borraría también el texto de una capa apagada que esté en el mismo lugar. */
  private sinTextoOculto(c: CambioTexto) {
    const lec = leer(this.doc.loadPage(c.pagina)), ls = c.modo === 'linea' ? lec.lineas.filter(l => l.id === c.id) : lec.bloques.filter(b => b.id === c.id).flatMap(b => b.lineas);
    const cuantas = (l: typeof lec) => l.lineas.flatMap(x => x.chars).filter(k => k.c.trim() && ls.some(x => { const q = cajaDe(k.quad), a = (q[0] + q[2]) / 2, b = (q[1] + q[3]) / 2; return a > x.rect[0] && a < x.rect[2] && b > x.rect[1] && b < x.rect[3]; })).length;
    const { doc } = abrirPDF(this.foto()); encenderCapas(doc); const todo = abrirPDF(doc.saveToBuffer(RAPIDO).asUint8Array().slice()).doc;
    const n = cuantas(leer(todo.loadPage(c.pagina))); doc.destroy(); todo.destroy();
    if (n > cuantas(lec)) throw new Error('Debajo de ese texto hay otro en una capa oculta del PDF, y se borraría. No lo cambié.');
  }
  buscarTexto(q: string): { pagina: number; rects: Rect[] }[] {
    const r: { pagina: number; rects: Rect[] }[] = [];
    if (q.trim()) for (let i = 0; i < this.doc.countPages(); i++) {
      const page = this.doc.loadPage(i), hs = page.search(q, 'ignore-case').map(h => h.map(cajaDe));
      // El buscador del motor se detiene en 500: en páginas así se completa letra por letra.
      if (hs.flat().length >= 500) {
        const vistos = new Set(hs.flat().map(h => `${Math.round(h[0])},${Math.round(h[1])}`)), busca = q.toLowerCase();
        for (const l of leer(page).lineas) {
          const t = l.chars.map(c => c.c.toLowerCase()[0]).join('');
          for (let k = t.indexOf(busca); k >= 0; k = t.indexOf(busca, k + busca.length)) {
            const cs = l.chars.slice(k, k + busca.length).map(c => cajaDe(c.quad)), h: Rect = [Math.min(...cs.map(c => c[0])), Math.min(...cs.map(c => c[1])), Math.max(...cs.map(c => c[2])), Math.max(...cs.map(c => c[3]))];
            if (!vistos.has(`${Math.round(h[0])},${Math.round(h[1])}`)) hs.push([h]);
          }
        }
      }
      for (const rects of hs) r.push({ pagina: i, rects });
    }
    return r;
  }

  // ---------- agregar y marcar ----------
  objetos(pagina: number): Objeto[] {
    return this.doc.loadPage(pagina).getAnnotations().map((a, indice): Objeto => {
      const tipo = TIPOS[a.getType()] ?? 'otro';
      let tam = 0, color: RGB = [0, 0, 0];
      if (tipo === 'texto') { const d = a.getDefaultAppearance(); tam = d.size; if (d.color.length === 3) color = d.color as RGB; else if (d.color.length === 1) color = [d.color[0], d.color[0], d.color[0]]; }
      return { indice, tipo, rect: a.getBounds(), texto: a.getContents() ?? '', tam, color, movible: ['texto', 'imagen', 'dibujo', 'nota'].includes(tipo) };
    }).filter(o => o.tipo !== 'otro');
  }
  private anot(pagina: number, indice: number) {
    const page = this.doc.loadPage(pagina), a = page.getAnnotations()[indice];
    if (!a) throw new Error('Ese elemento ya no existe.');
    return { page, a };
  }
  agregarTexto(pagina: number, rect: Rect, texto: string, tam: number, color: RGB) {
    comprobarLetras(texto);
    this.paso(() => {
      const a = this.doc.loadPage(pagina).createAnnotation('FreeText');
      a.setRect(cajaTexto(this.doc.loadPage(pagina), rect, texto, tam)); a.setDefaultAppearance('Helv', tam, color); a.setBorderWidth(0); a.setContents(texto); a.update();
    });
  }
  editarTexto(pagina: number, indice: number, rect: Rect, texto: string, tam: number, color: RGB) {
    comprobarLetras(texto);
    this.paso(() => {
      const { page, a } = this.anot(pagina, indice);
      if (!texto.trim()) { page.deleteAnnotation(a); return; }
      a.setRect(cajaTexto(page, rect, texto, tam)); a.setDefaultAppearance('Helv', tam, color); a.setContents(texto); a.update();
    });
  }
  agregarImagen(pagina: number, rect: Rect, png: Uint8Array) {
    this.paso(() => {
      const page = this.doc.loadPage(pagina), a = page.createAnnotation('Stamp');
      a.setRect(rect); a.setStampImage(imagenConTransparencia(png, giroDe(page.getObject()))); a.setRect(rect); a.update();
    });
  }
  agregarDibujo(pagina: number, trazos: Punto[][], color: RGB, grosor: number) {
    this.paso(() => {
      const a = this.doc.loadPage(pagina).createAnnotation('Ink');
      a.setInkList(trazos.map(t => t.length === 1 ? [t[0], [t[0][0] + 0.1, t[0][1]] as Punto] : t)); a.setColor(color); a.setBorderWidth(grosor); a.update();
    });
  }
  /** Marca el texto entre dos puntos, como al seleccionar con el ratón. */
  marcarTexto(pagina: number, desde: Punto, hasta: Punto, estilo: EstiloMarca, color: RGB): boolean {
    const quads = this.doc.loadPage(pagina).toStructuredText('').highlight(desde, hasta, 2000);
    if (!quads.length) return false;
    this.paso(() => {
      const a = this.doc.loadPage(pagina).createAnnotation(estilo);
      a.setQuadPoints(quads); a.setColor(color); a.update();
    });
    return true;
  }
  seleccion(pagina: number, desde: Punto, hasta: Punto): Rect[] { return this.doc.loadPage(pagina).toStructuredText('').highlight(desde, hasta, 2000).map(cajaDe); }
  agregarNota(pagina: number, p: Punto, texto: string) {
    this.paso(() => {
      const a = this.doc.loadPage(pagina).createAnnotation('Text');
      a.setRect([p[0], p[1], p[0] + 20, p[1] + 20]); a.setColor([1, 0.82, 0.2]); a.setContents(texto); a.update();
    });
  }
  editarNota(pagina: number, indice: number, texto: string) {
    this.paso(() => { const { page, a } = this.anot(pagina, indice); if (texto.trim()) { a.setContents(texto); a.update(); } else page.deleteAnnotation(a); });
  }
  moverObjeto(pagina: number, indice: number, rect: Rect) {
    this.paso(() => {
      const { a } = this.anot(pagina, indice);
      if (a.getType() === 'Ink') {
        const b = a.getBounds(), sx = (rect[2] - rect[0]) / (b[2] - b[0] || 1), sy = (rect[3] - rect[1]) / (b[3] - b[1] || 1);
        a.setInkList(a.getInkList().map(t => t.map(([x, y]) => [rect[0] + (x - b[0]) * sx, rect[1] + (y - b[1]) * sy] as Punto)));
      } else a.setRect(rect);
      a.update();
    });
  }
  borrarObjeto(pagina: number, indice: number) { this.paso(() => { const { page, a } = this.anot(pagina, indice); page.deleteAnnotation(a); }); }

  // ---------- tapar datos ----------
  marcarTapado(marcas: { pagina: number; rects: Rect[] }[], buscado = false) {
    this.paso(() => {
      for (const m of marcas) for (const r of m.rects) { const a = this.doc.loadPage(m.pagina).createAnnotation('Redact'); a.setRect(r); if (buscado) a.getObject().put('EdBuscado', true); a.update(); }
    });
  }
  /** Borra de verdad lo que está debajo: texto, parte de las fotos, dibujos, notas y campos. */
  aplicarTapados(): { zonas: number; quedan: number } {
    return this.paso(() => {
      const fondos = [...Array(this.doc.countPages()).keys()].map(i => { const p = this.doc.loadPage(i); return p.getAnnotations().some(a => a.getType() === 'Redact') ? fondosDe(p) : []; });
      // El dato también puede estar en una capa apagada: se encienden todas mientras se borra.
      const apagadas = hayCapasApagadas(this.doc);
      if (apagadas) { encenderCapas(this.doc); this.cargar(this.foto()); }
      let zonas = 0; const secretos = new Set<string>(), P = mupdf.PDFPage;
      for (let i = 0; i < this.doc.countPages(); i++) {
        const page = this.doc.loadPage(i), marcas = page.getAnnotations().filter(a => a.getType() === 'Redact');
        const cajas = marcas.map(a => ({ r: a.getRect(), buscado: a.getObject().get('EdBuscado').asBoolean() }));
        if (!cajas.length) continue;
        zonas += cajas.length;
        for (const l of leer(page).lineas) for (const { r, buscado } of cajas) {
          const t = l.chars.filter(c => { const q = cajaDe(c.quad), x = (q[0] + q[2]) / 2, y = (q[1] + q[3]) / 2; return x > r[0] && x < r[2] && y > r[1] && y < r[3]; }).map(c => c.c).join('').trim();
          if (t && (buscado || t.length >= 4)) secretos.add(t.toLowerCase());
        }
        const guardar = (t: string | null) => { const x = (t ?? '').trim().toLowerCase(); if (x.length >= 4) secretos.add(x); };
        for (const a of marcas) page.deleteAnnotation(a);
        for (const a of [...page.getAnnotations()]) if (cajas.some(c => toca(c.r, a.getBounds()))) { guardar(a.getContents()); page.deleteAnnotation(a); }
        for (const w of [...page.getWidgets()]) if (cajas.some(c => toca(c.r, w.getBounds()))) {
          if (w.isText() || w.isChoice()) { guardar(w.getValue()); limpiarCampo(w.getObject()); }
          // El valor puede vivir en el campo padre: se borra también ahí.
          // En un grupo de opciones, solo si la tapada era la elegida.
          const as = w.getObject().get('AS'), sube = w.isText() || w.isChoice() || (as.isName() && as.asName() !== 'Off');
          if (sube) for (let o = w.getObject(); o.isDictionary(); o = o.get('Parent')) for (const k of ['V', 'DV', 'RV', 'AP', 'I']) o.delete(k);
          page.deleteAnnotation(w);
        }
        const trazos = trazosDe(page), dibujos = cajas.map(c => trazos.some(t => toca(t, c.r)) ? P.REDACT_LINE_ART_REMOVE_IF_TOUCHED : P.REDACT_LINE_ART_REMOVE_IF_COVERED);
        const dentro = (r: Rect, c: { quad: mupdf.Quad }) => { const q = cajaDe(c.quad), x = (q[0] + q[2]) / 2, y = (q[1] + q[3]) / 2; return x > r[0] && x < r[2] && y > r[1] && y < r[3]; };
        const todas = leer(page).lineas;
        // Hacia dónde va el texto de cada zona: el margen se recorta solo a lo alto de la letra.
        const sentidos = cajas.map(({ r }) => { const l = todas.find(l => l.chars.some(c => dentro(r, c))); return !l || Math.abs(l.dir[0]) > 0.99 ? 'h' : Math.abs(l.dir[1]) > 0.99 ? 'v' : ''; });
        // Cada pasada se hace de una vez para toda la página: con cientos de zonas, una por una tardaría mucho.
        const aplicarQuads = (qs: mupdf.Quad[], negro: boolean, foto: number, dibujo: number, texto: number) => {
          if (!qs.length) return;
          const a = page.createAnnotation('Redact'); a.setQuadPoints(qs); a.applyRedaction(negro ? 1 : 0, foto, dibujo, texto);
        };
        const aplicar = (rs: Rect[], negro: boolean, foto: number, dibujo: number, texto: number) => aplicarQuads(rs.map(r => [r[0], r[1], r[2], r[1], r[0], r[3], r[2], r[3]] as mupdf.Quad), negro, foto, dibujo, texto);
        const encoger = ({ r, buscado }: { r: Rect; buscado: boolean }, f: number, s: string): Rect => { if (s !== 'h') { const m = buscado && s === 'v' ? (r[2] - r[0]) * f : 0; return [r[0] + m, r[1], r[2] - m, r[3]]; } const m = buscado ? (r[3] - r[1]) * f : 0, x = buscado && f > 0.2 ? Math.min(0.6, (r[2] - r[0]) * 0.1) : 0; return [r[0] + x, r[1] + m, r[2] - x, r[3] - m]; };
        // Primero las letras: lo que salió del buscador usa solo la franja central, para no tocar las líneas vecinas.
        const letras = (qs: mupdf.Quad[]) => aplicarQuads(qs, false, P.REDACT_IMAGE_NONE, P.REDACT_LINE_ART_NONE, P.REDACT_TEXT_REMOVE);
        letras(todas.flatMap(l => l.chars).filter(c => cajas.some(k => dentro(k.r, c))).map(c => franja(c.quad)));
        aplicar(cajas.map((c, k) => encoger(c, 0.35, sentidos[k])), false, P.REDACT_IMAGE_NONE, P.REDACT_LINE_ART_NONE, P.REDACT_TEXT_REMOVE);
        // Comprobación: si alguna letra sigue dentro de una zona, se borra la zona completa.
        const resto = leer(page).lineas.flatMap(l => l.chars).filter(c => c.c.trim());
        aplicar(cajas.filter(k => resto.some(c => dentro(k.r, c))).map(k => k.r), false, P.REDACT_IMAGE_NONE, P.REDACT_LINE_ART_NONE, P.REDACT_TEXT_REMOVE);
        // Después las fotos y los dibujos, y el recuadro negro.
        for (const d of [P.REDACT_LINE_ART_REMOVE_IF_TOUCHED, P.REDACT_LINE_ART_REMOVE_IF_COVERED])
          aplicar(cajas.map((c, k) => ({ c, k })).filter(({ k }) => dibujos[k] === d).map(({ c, k }) => encoger(c, 0.08, sentidos[k])), true, P.REDACT_IMAGE_PIXELS, d, P.REDACT_TEXT_NONE);
        // Al quitar una firma se van los fondos que tocaba: vuelven debajo de todo.
        const vuelven = fondos[i].filter(f => cajas.some((c, k) => dibujos[k] === P.REDACT_LINE_ART_REMOVE_IF_TOUCHED && toca(f.caja, c.r)) && !cajas.some(c => f.caja[0] >= c.r[0] && f.caja[1] >= c.r[1] && f.caja[2] <= c.r[2] && f.caja[3] <= c.r[3]));
        if (vuelven.length) {
          const o = page.getObject(), previo = o.get('Contents'), arr = this.doc.newArray(); arr.push(this.doc.addStream(vuelven.map(f => f.ops).join(''), {}));
          if (previo.isArray()) previo.forEach(v => { arr.push(v); }); else if (!previo.isNull()) arr.push(previo);
          o.put('Contents', arr);
        }
      }
      if (!zonas) return { zonas, quedan: 0 };
      this.limpiarDatosOcultos(secretos);
      let quedan = 0;
      for (const t of secretos) {
        quedan += this.buscarTexto(t).length;
        for (let i = 0; i < this.doc.countPages(); i++) {
          const page = this.doc.loadPage(i);
          for (const a of page.getAnnotations()) if ((a.getContents() ?? '').toLowerCase().includes(t)) quedan++;
          for (const w of page.getWidgets()) if ((w.getValue() ?? '').toLowerCase().includes(t)) quedan++;
        }
      }
      if (apagadas) { restaurarCapas(this.doc); this.cargar(this.foto()); }
      return { zonas, quedan };
    });
  }
  /** El dato también puede estar en el título del archivo, el índice o las descripciones internas. */
  private limpiarDatosOcultos(secretos: Set<string>) {
    const tr = this.doc.getTrailer(), raiz = tr.get('Root');
    tr.delete('Info'); raiz.delete('Metadata'); raiz.delete('StructTreeRoot'); raiz.delete('MarkInfo'); raiz.delete('PieceInfo');
    for (let i = 0; i < this.doc.countPages(); i++) for (const k of ['Metadata', 'PieceInfo', 'Thumb']) this.doc.findPage(i).delete(k);
    // Los adjuntos (por ejemplo, el XML de una factura) suelen repetir los mismos datos.
    raiz.delete('AF'); if (raiz.get('Names').isDictionary()) raiz.get('Names').delete('EmbeddedFiles');
    if (raiz.get('AcroForm').isDictionary()) raiz.get('AcroForm').delete('XFA');
    for (let i = 0; i < this.doc.countPages(); i++) { this.doc.findPage(i).delete('AF'); const p = this.doc.loadPage(i); for (const a of [...p.getAnnotations()]) if (a.getType() === 'FileAttachment') p.deleteAnnotation(a); }
    const largos = [...secretos].filter(s => s.length >= 3), delata = (u: string) => { let d = u; try { d = decodeURIComponent(u); } catch { /* dirección mal escrita */ } return largos.some(s => u.toLowerCase().includes(s) || d.toLowerCase().includes(s)); };
    for (let i = 0; i < this.doc.countPages(); i++) { const p = this.doc.loadPage(i); for (const l of [...p.getLinks()]) if (delata(l.getURI() ?? '')) p.deleteLink(l); }
    const vistos = new Set<number>();
    const recorrer = (o: mupdf.PDFObject) => {
      for (; o.isDictionary(); o = o.get('Next')) {
        if (o.isIndirect()) { if (vistos.has(o.asIndirect())) return; vistos.add(o.asIndirect()); }
        const t = o.get('Title').isString() ? o.get('Title').asString().toLowerCase() : '';
        const u = o.get('A').isDictionary() ? o.get('A', 'URI') : null; if (u?.isString() && delata(u.asString())) o.delete('A');
        if (largos.some(s => t.includes(s))) o.put('Title', this.doc.newString('[tapado]'));
        recorrer(o.get('First'));
      }
    };
    recorrer(raiz.get('Outlines'));
  }

  // ---------- formularios ----------
  campos(pagina: number): Campo[] {
    return this.doc.loadPage(pagina).getWidgets().map((w, indice): Campo | null => {
      const clase = w.isText() ? 'texto' : w.isCheckbox() ? 'casilla' : w.isRadioButton() ? 'opcion' : w.isChoice() ? 'lista' : null;
      if (!clase) return null;
      const as = w.getObject().get('AS');
      return {
        indice, clase, rect: w.getBounds(), nombre: w.getLabel() || w.getName(), valor: w.getValue() ?? '', marcado: as.isName() && as.asName() !== 'Off',
        opciones: w.isChoice() ? opcionesDe(w) : [], multilinea: w.isText() && w.isMultiline(), soloLectura: w.isReadOnly(), maximo: w.isText() ? w.getMaxLen() : 0,
      };
    }).filter((c): c is Campo => !!c);
  }
  llenarCampo(pagina: number, indice: number, valor: string | null) {
    this.paso(() => {
      const page = this.doc.loadPage(pagina), w = page.getWidgets()[indice];
      if (!w) throw new Error('Ese campo ya no existe.');
      if (valor === null) w.toggle(); else if (w.isChoice()) w.setChoiceValue(opcionesDe(w).find(o => o.valor === valor)?.nombre ?? valor); else w.setTextValue(valor);
      for (let i = 0; i < this.doc.countPages(); i++) this.doc.loadPage(i).update();
      if (valor !== null && w.isChoice()) {
        // Se ve el nombre ("Perú"), pero el formulario guarda su código ("PE").
        let o = w.getObject(); while (o.get('V').isNull() && o.get('Parent').isDictionary()) o = o.get('Parent');
        o.put('V', this.doc.newString(valor));
      }
    });
  }

  // ---------- páginas ----------
  ordenar(orden: number[]) { if (!orden.length) throw new Error('El PDF tiene que quedar con al menos una página.'); this.paso(() => reordenar(this.doc, orden, true)); }
  girar(paginas: number[], grados: number) {
    this.paso(() => { for (const i of paginas) { const o = this.doc.findPage(i); o.put('Rotate', (giroDe(o) + grados + 360) % 360); } });
  }
  paginaBlanca(en: number) {
    this.paso(() => {
      const b = this.doc.loadPage(Math.max(0, Math.min(en - 1, this.doc.countPages() - 1))).getBounds();
      this.doc.insertPage(en, this.doc.addPage([0, 0, b[2] - b[0], b[3] - b[1]], 0, {}, ''));
    });
  }
  duplicar(pagina: number) { this.paso(() => { insertarPaginas(this.doc, abrirPDF(this.foto()).doc, pagina + 1, [pagina]); }); }
  /** Une otros archivos (PDF o fotos) a partir de la posición dada. Devuelve cuántas páginas entraron. */
  unir(archivos: { datos: Uint8Array; esImagen: boolean; clave?: string }[], en: number): number {
    const otros = archivos.map(a => a.esImagen ? imagenAPDF(a.datos) : abrirPDF(a.datos, a.clave).doc);
    return this.paso(() => {
      let k = en;
      for (const o of otros) { const n = o.countPages(); insertarPaginas(this.doc, o, k, [...Array(n).keys()]); k += n; }
      return k - en;
    });
  }
  extraer(paginas: number[]): Uint8Array {
    const { doc } = abrirPDF(this.foto());
    reordenar(doc, paginas, false);
    const b = doc.saveToBuffer(FINAL).asUint8Array().slice(); doc.destroy(); return b;
  }

  // ---------- escaneados ----------
  necesitaLectura(): number[] {
    const r: number[] = [];
    for (let i = 0; i < this.doc.countPages(); i++) {
      if (leer(this.doc.loadPage(i)).lineas.some(l => l.chars.some(c => c.estilo.invisible))) continue; // ya se leyó
      let letras = 0, foto = 0;
      const p = this.doc.loadPage(i), b = p.getBounds(), area = (b[2] - b[0]) * (b[3] - b[1]);
      p.toStructuredText('preserve-images').walk({ onChar(c) { if (c.trim()) letras++; }, onImageBlock(q) { foto += (q[2] - q[0]) * (q[3] - q[1]); } });
      // Muchos escáneres agregan un pie de página pequeño: no cuenta como texto.
      if ((letras < 10 && foto > area * 0.3) || (letras < 200 && foto > area * 0.7)) r.push(i);
    }
    return r;
  }
  ponerLectura(pagina: number, lineas: LineaOCR[]) { this.paso(() => {
    const page = this.doc.loadPage(pagina), ya = leer(page).lineas.map(l => l.rect);
    // No repite lo que ya era texto de verdad.
    const nuevas = lineas.filter(l => !ya.some(r => { const y = (l.rect[1] + l.rect[3]) / 2; return y > r[1] && y < r[3] && l.rect[0] < r[2] && l.rect[2] > r[0]; }));
    if (nuevas.length) ponerTextoReconocido(this.doc, page, nuevas);
  }); }

  // ---------- guardar ----------
  /** fijo: la firma y lo agregado quedan pegados a la página y ya no se pueden mover. */
  guardar(fijo: boolean): Uint8Array {
    const { doc } = abrirPDF(this.foto());
    if (fijo) {
      // Los adjuntos y lo que está en una capa no se pegan a la página: se destruirían o quedarían a la vista.
      const aparte: { p: number; a: mupdf.PDFObject }[] = [];
      for (let p = 0; p < doc.countPages(); p++) {
        const o = doc.findPage(p), as = o.get('Annots'); if (!as.isArray()) continue;
        const siguen = doc.newArray(); let n = 0;
        as.forEach(a => { const t = a.get('Subtype'); if (a.isIndirect() && t.isName() && t.asName() !== 'Widget' && (!a.get('OC').isNull() || t.asName() === 'FileAttachment')) { aparte.push({ p, a }); n++; } else siguen.push(a); });
        if (n) o.put('Annots', siguen);
      }
      // Las notas se apartan para que sigan siendo notas que se abren.
      const notas: { p: number; rect: Rect; texto: string; color: mupdf.AnnotColor; autor: string }[] = [];
      for (let i = 0; i < doc.countPages(); i++) {
        const page = doc.loadPage(i);
        for (const a of [...page.getAnnotations()]) {
          const tipo = a.getType(), autor = a.hasAuthor() ? a.getAuthor() : '';
          if (tipo === 'Text') { notas.push({ p: i, rect: a.getRect(), texto: a.getContents(), color: a.getColor(), autor }); page.deleteAnnotation(a); }
          else if (!['FreeText', 'Stamp', 'Link', 'Redact', 'Popup'].includes(tipo) && a.getContents()?.trim()) {
            // El comentario de un resaltado se conserva como nota al lado.
            const b = a.getBounds(), x = Math.min(b[2] + 2, page.getBounds()[2] - 20);
            notas.push({ p: i, rect: [x, b[1], x + 20, b[1] + 20], texto: a.getContents(), color: [1, 0.82, 0.2], autor });
          }
        }
      }
      doc.bake(true, false);
      for (const n of notas) { const a = doc.loadPage(n.p).createAnnotation('Text'); a.setRect(n.rect); a.setContents(n.texto); a.setColor(n.color); if (n.autor) a.setAuthor(n.autor); a.update(); }
      for (const { p, a } of aparte) { const o = doc.findPage(p); if (!o.get('Annots').isArray()) o.put('Annots', doc.newArray()); o.get('Annots').push(a); }
    }
    const b = doc.saveToBuffer(FINAL).asUint8Array().slice(); doc.destroy(); return b;
  }
}

/** Copia páginas de otro PDF con sus notas, enlaces web y campos de formulario. */
export function insertarPaginas(dst: mupdf.PDFDocument, src: mupdf.PDFDocument, en: number, paginas: number[]) {
  const mapa = dst.newGraftMap();
  const raices = new Map<number, mupdf.PDFObject>();
  copiarCapas(dst, src, mapa);
  const origForm = src.getTrailer().get('Root', 'AcroForm');
  // Se corta el enlace de cada elemento con su página para no arrastrar el documento entero.
  for (let i = 0; i < src.countPages(); i++) {
    const as = src.findPage(i).get('Annots');
    if (as.isArray()) as.forEach(a => { a.delete('P'); });
  }
  const listas = paginas.map(i => {
    const as = src.findPage(i).get('Annots'), r: mupdf.PDFObject[] = [];
    if (as.isArray()) as.forEach(a => {
      const tipo = a.get('Subtype').isName() ? a.get('Subtype').asName() : '';
      if (tipo === 'Popup') return;
      if (tipo === 'Link' && (!a.get('Dest').isNull() || a.get('A', 'S').isNull() || a.get('A', 'S').asName() !== 'URI')) return;
      a.delete('Popup'); a.delete('StructParent');
      r.push(a);
    });
    return r;
  });
  const nombres = new Set<string>();
  const raizDst = dst.getTrailer().get('Root');
  if (listas.flat().some(a => a.get('Subtype').isName() && a.get('Subtype').asName() === 'Widget')) {
    if (!raizDst.get('AcroForm').isDictionary()) raizDst.put('AcroForm', dst.addObject({ Fields: [] }));
    const f = raizDst.get('AcroForm');
    if (!f.get('Fields').isArray()) f.put('Fields', dst.newArray());
    f.get('Fields').forEach(x => { if (x.get('T').isString()) nombres.add(x.get('T').asString()); });
    const dr = origForm.isDictionary() ? origForm.get('DR', 'Font') : null;
    if (dr?.isDictionary()) {
      if (!f.get('DR').isDictionary()) f.put('DR', dst.newDictionary());
      if (!f.get('DR', 'Font').isDictionary()) f.get('DR').put('Font', dst.newDictionary());
      dr.forEach((v, k) => { if (f.get('DR', 'Font', k).isNull()) f.get('DR', 'Font').put(k as string, mapa.graftObject(v)); });
    }
    if (origForm.isDictionary() && f.get('DA').isNull() && origForm.get('DA').isString()) f.put('DA', mapa.graftObject(origForm.get('DA')));
  }
  paginas.forEach((i, k) => {
    mapa.graftPage(en + k, src, i);
    const destino = dst.findPage(en + k), arr = dst.newArray();
    for (const a of listas[k]) {
      const nuevo = mapa.graftObject(a);
      const ref = nuevo.isIndirect() ? nuevo : dst.addObject(nuevo);
      ref.put('P', destino); arr.push(ref);
      if (a.get('Subtype').asName() === 'Widget') {
        let raiz = ref;
        while (raiz.get('Parent').isDictionary()) raiz = raiz.get('Parent');
        if (raiz.isIndirect() && !raices.has(raiz.asIndirect())) {
          raices.set(raiz.asIndirect(), raiz);
          const t = raiz.get('T').isString() ? raiz.get('T').asString() : 'campo';
          let libre = t;
          for (let n = 2; nombres.has(libre); n++) libre = `${t}_${n}`;
          nombres.add(libre); if (libre !== t) raiz.put('T', dst.newString(libre));
          raizDst.get('AcroForm', 'Fields').push(raiz);
        }
      }
    }
    if (arr.length) destino.put('Annots', arr);
  });
}
