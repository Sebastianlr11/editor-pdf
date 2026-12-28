import * as mupdf from 'mupdf';
import type { BloqueTexto, BuscadorLetras, CambioTexto, LineaTexto, LineaOCR, Punto, Rect, ResultadoTexto, RGB } from './tipos';
import { buscarReemplazo, esCursiva, esNegrita, esRecortada, incrustar, nombreLimpio } from './letras';

type Lineal = [number, number, number, number];
interface Estilo { font: mupdf.Font; clave: string; tam: number; color: RGB; lineal: Lineal; invisible: boolean; alfa: number; mezcla: string; capa: string }
interface Caracter {
  c: string; origen: Punto; quad: mupdf.Quad; estilo: Estilo;
  /** Número del dibujo dentro de la letra; undefined si es un espacio que no existe en el PDF. */
  gid?: number;
  /** true si comparte dibujo con el carácter anterior (ligaduras como "fi"). */
  pegado: boolean;
}
interface Linea { id: number; bloque: number; rect: Rect; dir: Punto; vertical: boolean; chars: Caracter[] }
interface Bloque { id: number; rect: Rect; lineas: Linea[] }
export interface Lectura { bloques: Bloque[]; lineas: Linea[]; mapas: Map<string, Map<string, number>> }

const claveFuente = (f: mupdf.Font) => `${f.getName()}@${(f as unknown as { pointer: number }).pointer}`;
const mediana = (xs: number[]) => { const o = [...xs].sort((a, b) => a - b); return o[o.length >> 1]; };

/** El texto reconocido viene ensanchado para calzar con la foto; al escribir se usa su proporción normal. */
const sinEstirar = ([a, b, c, d]: Lineal): Lineal => { const f = Math.hypot(c, d) / (Math.hypot(a, b) || 1); return [a * f, b * f, c, d]; };

interface Dibujo { gid: number; uni: string; m: mupdf.Matrix; font: mupdf.Font; invisible: boolean; pegado: boolean; alfa: number; mezcla: string; capa: string }

export function leer(page: mupdf.PDFPage): Lectura {
  const dibujos = new Map<string, Dibujo[]>();
  const mapas = new Map<string, Map<string, number>>();
  const grupos: { alfa: number; mezcla: string }[] = [], capas: string[] = [];
  const recoger = (invisible: boolean) => (text: mupdf.Text, ...r: unknown[]) => {
    const ctm = r.find(x => Array.isArray(x) && x.length === 6) as mupdf.Matrix;
    const alfa = ((r.filter(x => typeof x === 'number').at(-1) as number | undefined) ?? 1) * grupos.reduce((a, b) => a * b.alfa, 1), mezcla = grupos.findLast(g => g.mezcla !== 'Normal')?.mezcla ?? 'Normal', capa = capas.at(-1) ?? '';
    let previo: Dibujo | null = null;
    text.walk({
      showGlyph(font, trm, gid, unicode) {
        const m = mupdf.Matrix.concat(trm, ctm);
        const uni = unicode > 0 ? String.fromCodePoint(unicode) : '';
        const clave = claveFuente(font);
        let mapa = mapas.get(clave);
        if (!mapa) mapas.set(clave, (mapa = new Map()));
        if (gid < 0) {
          // El dibujo anterior representa varias letras: no sirve para escribir una sola.
          if (previo && mapa.get(previo.uni) === previo.gid) mapa.delete(previo.uni);
        } else if (uni && !mapa.has(uni)) mapa.set(uni, gid);
        const d: Dibujo = { gid, uni, m, font, invisible, pegado: gid < 0, alfa, mezcla, capa };
        const k = `${Math.round(m[4])},${Math.round(m[5])}`;
        (dibujos.get(k) ?? dibujos.set(k, []).get(k)!).push(d);
        if (gid >= 0) previo = d;
      },
    });
  };
  const dev = new mupdf.Device({
    fillText: recoger(false), strokeText: recoger(false), clipText: recoger(false), clipStrokeText: recoger(false), ignoreText: recoger(true),
    beginGroup: (...r: unknown[]) => { const a = r.at(-1), m = r.at(-2); grupos.push({ alfa: typeof a === 'number' ? a : 1, mezcla: typeof m === 'string' ? m : 'Normal' }); }, endGroup: () => { grupos.pop(); },
    beginLayer: (n: string) => { capas.push(n); }, endLayer: () => { capas.pop(); },
  });
  page.runPageContents(dev, mupdf.Matrix.identity);
  dev.close();

  const hallar = (c: string, o: Punto): Dibujo | undefined => {
    let mejor: Dibujo | undefined, dist = 0.3;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
      for (const d of dibujos.get(`${Math.round(o[0]) + i},${Math.round(o[1]) + j}`) ?? []) {
        const e = Math.hypot(d.m[4] - o[0], d.m[5] - o[1]) + (d.uni === c ? 0 : 0.2) + (d.invisible ? 0.01 : 0);
        if (e < dist) { dist = e; mejor = d; }
      }
    return mejor;
  };

  const bloques: Bloque[] = [], lineas: Linea[] = [];
  let bloque: Bloque, linea: Linea;
  const lista = new mupdf.DisplayList(page.getBounds());
  const dl = new mupdf.DisplayListDevice(lista);
  page.runPageContents(dl, mupdf.Matrix.identity); dl.close();
  lista.toStructuredText('preserve-whitespace,preserve-ligatures').walk({
    beginTextBlock(rect) { bloque = { id: bloques.length, rect, lineas: [] }; },
    beginLine(rect, wmode, dir) { linea = { id: 0, bloque: bloque.id, rect, dir, vertical: wmode === 1, chars: [] }; },
    onChar(c, origen, font, tam, quad, color) {
      const d = hallar(c, origen);
      const rgb: RGB = color.length === 3 ? [...color] as RGB : [color[0], color[0], color[0]];
      const f = d?.font ?? font;
      const lineal: Lineal = d ? [d.m[0], d.m[1], d.m[2], d.m[3]]
        : [tam * linea.dir[0], tam * linea.dir[1], tam * linea.dir[1], -tam * linea.dir[0]];
      linea.chars.push({
        c, origen, quad, gid: d && d.gid >= 0 && (d.uni === c || !/\s/.test(c)) ? d.gid : undefined, pegado: !!d?.pegado,
        estilo: { font: f, clave: claveFuente(f), tam, color: rgb, lineal: d?.invisible ? sinEstirar(lineal) : lineal, invisible: !!d?.invisible, alfa: d && !d.invisible ? d.alfa : 1, mezcla: d && !d.invisible ? d.mezcla : 'Normal', capa: d?.capa ?? '' },
      });
    },
    endLine() {
      while (linea.chars.length && /\s/.test(linea.chars.at(-1)!.c)) linea.chars.pop();
      while (linea.chars.length && /\s/.test(linea.chars[0].c)) linea.chars.shift();
      if (!linea.chars.length) return;
      linea.id = lineas.length; lineas.push(linea); bloque.lineas.push(linea);
    },
    endTextBlock() { if (bloque.lineas.length) { bloque.id = bloques.length; for (const l of bloque.lineas) l.bloque = bloque.id; bloques.push(bloque); } },
  });
  return { bloques, lineas, mapas };
}

/** Tamaño que más se repite: una viñeta o un superíndice no cuentan. */
function tamComun(cs: Caracter[]): number {
  const n = new Map<number, number>();
  for (const c of cs) if (!/\s/.test(c.c)) { const t = Math.round(c.estilo.tam * 10) / 10; n.set(t, (n.get(t) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? cs[0].estilo.tam;
}
const textoDe = (l: Linea) => l.chars.map(x => x.c).join('');
const proy = (l: Linea, p: Punto) => p[0] * l.dir[0] + p[1] * l.dir[1];
const finDe = (l: Linea, c: Caracter) => Math.max(proy(l, [c.quad[2], c.quad[3]]), proy(l, [c.quad[6], c.quad[7]]));
const horizontal = (l: Linea) => !l.vertical && l.dir[0] > 0.999;

/** Une las líneas de un párrafo; "\n" solo donde el autor cortó a propósito. */
function unir(b: Bloque): { chars: (Caracter | null)[]; texto: string } {
  const der = Math.max(...b.lineas.map(l => l.rect[2])), izq = Math.min(...b.lineas.map(l => l.rect[0]));
  const cortes = b.lineas.slice(1).map((l, i) => {
    const ant = b.lineas[i];
    if (Math.abs(ant.chars[0].origen[1] - l.chars[0].origen[1]) < ant.chars[0].estilo.tam * 0.3) return false;
    const palabra = l.chars.findIndex(x => /\s/.test(x.c)), ultimo = l.chars[(palabra < 0 ? l.chars.length : palabra) - 1];
    const libreD = der - ant.rect[2], libreI = ant.rect[0] - izq;
    const libre = Math.abs(libreD - libreI) < 2 ? libreD + libreI : libreD; // centrado: sobra a ambos lados
    // Si la palabra siguiente cabía y aun así bajó, el corte fue a propósito.
    return libre > finDe(l, ultimo) - proy(l, l.chars[0].origen) + l.chars[0].estilo.tam * 0.6;
  });
  // Si casi todos los cortes son a propósito (una dirección, una lista), lo son todos.
  const n = cortes.filter(Boolean).length, todos = n > 0 && n >= cortes.length / 2;
  const chars: (Caracter | null)[] = [];
  let texto = '';
  b.lineas.forEach((l, i) => {
    if (i) { chars.push(null); texto += todos || cortes[i - 1] ? '\n' : ' '; }
    for (const c of l.chars) { chars.push(c); texto += c.c; }
  });
  return { chars, texto };
}

export function describir(lec: Lectura): BloqueTexto[] {
  return lec.bloques.map(b => ({
    id: b.id, rect: b.rect, texto: unir(b).texto,
    lineas: b.lineas.map((l): LineaTexto => {
      const cuenta = new Map<Estilo['clave'], { n: number; e: Estilo }>();
      for (const c of l.chars) { const v = cuenta.get(c.estilo.clave) ?? { n: 0, e: c.estilo }; v.n++; cuenta.set(c.estilo.clave, v); }
      const e = [...cuenta.values()].sort((a, z) => z.n - a.n)[0].e;
      return {
        id: l.id, bloque: b.id, texto: textoDe(l), rect: l.rect, fuente: nombreLimpio(e.font.getName()), tam: tamComun(l.chars),
        color: e.color, negrita: esNegrita(e.font), cursiva: esCursiva(e.font), horizontal: horizontal(l), escaneada: e.invisible,
      };
    }),
  }));
}

/** Pieza nueva a dibujar: puede venir del original o ser recién escrita. */
interface Pieza { c: string; viejo: Caracter | null; estilo: Estilo; gid?: number; avance: number; font: mupdf.Font; dx: number; dy: number }

export async function cambiarTexto(doc: mupdf.PDFDocument, page: mupdf.PDFPage, cambio: CambioTexto, buscar: BuscadorLetras | null): Promise<ResultadoTexto> {
  const lec = leer(page);
  const esParrafo = cambio.modo === 'parrafo';
  const linea = esParrafo ? null : lec.lineas[cambio.id];
  const bloque: Bloque | undefined = esParrafo ? lec.bloques[cambio.id] : linea ? { id: linea.bloque, rect: linea.rect, lineas: [linea] } : undefined;
  if (!bloque) throw new Error('No encontré ese texto. Vuelve a hacer clic sobre él.');
  const u = unir(bloque);
  if (u.texto !== cambio.original) throw new Error('El texto cambió mientras lo editabas. Vuelve a hacer clic sobre él.');
  if (bloque.lineas.some(l => l.vertical)) throw new Error('Todavía no puedo editar texto escrito en vertical.');
  if (esParrafo && !bloque.lineas.every(horizontal)) throw new Error('Este párrafo está inclinado: edítalo línea por línea.');

  const nuevo = cambio.nuevo.replace(/\r/g, '').replace(/\t/g, ' ').replace(/\s+$/, '');
  if (!esParrafo && nuevo.includes('\n')) throw new Error('Una línea no puede tener saltos. Usa el modo párrafo.');
  const viejoT = u.texto, resultado: ResultadoTexto = { letraCambiada: null, seSale: false, seMonta: false, faltantes: '' };
  const conEstilo = cambio.tam !== undefined || cambio.color !== undefined;
  if (nuevo === viejoT && !conEstilo) return resultado;

  let pre = 0;
  while (pre < nuevo.length && pre < viejoT.length && nuevo[pre] === viejoT[pre]) pre++;
  let suf = 0;
  while (suf < nuevo.length - pre && suf < viejoT.length - pre && nuevo[nuevo.length - 1 - suf] === viejoT[viejoT.length - 1 - suf]) suf++;

  const primeros = u.chars.filter((x): x is Caracter => !!x);
  const cercano = (i: number, atras: boolean): Estilo => {
    for (let k = i; k >= 0 && k < u.chars.length; k += atras ? -1 : 1) if (u.chars[k]) return u.chars[k]!.estilo;
    return primeros[atras ? 0 : primeros.length - 1].estilo;
  };
  const reemplaza = viejoT.length - suf > pre;
  const estiloNuevo = reemplaza ? cercano(pre, false) : cercano(pre - 1, true);

  const escaneado = primeros.some(c => c.estilo.invisible);
  const colores = escaneado ? muestrearColores(page, bloque.rect) : null;

  // Une cada letra nueva con la original cuando es la misma.
  const items: { c: string; viejo: Caracter | null; estilo: Estilo; indiceViejo: number }[] = [];
  for (let i = 0; i < nuevo.length;) {
    const cp = String.fromCodePoint(nuevo.codePointAt(i)!);
    const iv = i < pre ? i : i >= nuevo.length - suf ? i - nuevo.length + viejoT.length : -1;
    const viejo = iv >= 0 ? u.chars[iv] : null;
    items.push({ c: cp, viejo, estilo: viejo?.estilo ?? (iv >= 0 ? cercano(iv, true) : estiloNuevo), indiceViejo: iv });
    i += cp.length;
  }
  // Una ligadura a medias se vuelve a escribir letra por letra.
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.viejo && u.chars[it.indiceViejo + 1]?.pegado && !it.viejo.pegado) {
      let k = 1, completa = true;
      while (u.chars[it.indiceViejo + k]?.pegado) { if (items[i + k]?.indiceViejo !== it.indiceViejo + k) completa = false; k++; }
      if (!completa) for (let j = 0; j < k; j++) if (items[i + j]?.viejo) items[i + j].viejo = null;
    } else if (it.viejo?.pegado && !items[i - 1]?.viejo) it.viejo = null;
  }

  // ¿La letra original alcanza para escribir todo, o hay que usar otra?
  const gidEn = (e: Estilo, c: string): number | undefined => {
    const g = lec.mapas.get(e.clave)?.get(c);
    if (g !== undefined) return g;
    if (esRecortada(e.font.getName())) return undefined;
    const k = e.font.encodeCharacter(c.codePointAt(0)!);
    return k > 0 ? k : undefined;
  };
  const cambiadas = new Map<string, Awaited<ReturnType<typeof buscarReemplazo>>>();
  const noIncrustables = new Set<string>();
  for (const clave of new Set(items.map(i => i.estilo.clave))) {
    const propios = items.filter(i => i.estilo.clave === clave), e = propios[0].estilo;
    let falta = e.invisible || propios.some(i => !/\s/.test(i.c) && !i.viejo?.pegado && i.viejo?.gid === undefined && gidEn(e, i.c) === undefined);
    if (!falta) { try { doc.addFont(e.font); } catch { falta = true; noIncrustables.add(clave); } }
    if (falta) {
      const r = await buscarReemplazo(e.font, buscar);
      cambiadas.set(clave, r);
      if (!resultado.letraCambiada || resultado.letraCambiada.identica)
        resultado.letraCambiada = { de: escaneado ? 'escaneado' : nombreLimpio(e.font.getName()), a: r.nombre, identica: r.identica && !escaneado };
    }
  }

  // Ancho normal del espacio en este texto.
  const huecos: number[] = [];
  for (const l of bloque.lineas) l.chars.forEach((c, i) => {
    if (/\s/.test(c.c) && l.chars[i + 1]) huecos.push((proy(l, l.chars[i + 1].origen) - proy(l, c.origen)) / c.estilo.tam);
  });
  const espacio = (e: Estilo) => {
    if (!esParrafo && huecos.length) return mediana(huecos) * e.tam;
    const g = gidEn(e, ' ');
    const w = g !== undefined ? e.font.advanceGlyph(g) : 0;
    return (w > 0.1 && w < 0.7 ? w : huecos.length ? Math.min(...huecos) : 0.26) * e.tam;
  };

  const lineaDe = new Map<Caracter, Linea>();
  for (const l of bloque.lineas) for (const c of l.chars) lineaDe.set(c, l);
  const factor = cambio.tam ? cambio.tam / tamComun(primeros) : 1;

  const piezas: Pieza[] = items.map(it => {
    const r = cambiadas.get(it.estilo.clave), e = it.estilo;
    const blanco = /\s/.test(it.c);
    if (it.viejo && !r) {
      const l = lineaDe.get(it.viejo)!, k = l.chars.indexOf(it.viejo), sig = l.chars[k + 1], t = proy(l, it.viejo.origen);
      let avance = (sig ? proy(l, sig.origen) : finDe(l, it.viejo)) - t;
      if (blanco && esParrafo) avance = espacio(e);
      // Altura propia respecto a la línea (superíndices).
      const base = l.chars[0].origen, d: Punto = [it.viejo.origen[0] - base[0], it.viejo.origen[1] - base[1]];
      const n = -d[0] * l.dir[1] + d[1] * l.dir[0];
      return { c: it.c, viejo: it.viejo, estilo: e, gid: it.viejo.pegado ? undefined : it.viejo.gid ?? (blanco ? undefined : gidEn(e, it.c)), avance: avance * factor, font: e.font, dx: 0, dy: n * factor };
    }
    const font = r?.font ?? e.font;
    let gid = r ? (font.encodeCharacter(it.c.codePointAt(0)!) || undefined) : gidEn(e, it.c);
    if (gid === undefined && !blanco && !resultado.faltantes.includes(it.c)) resultado.faltantes += it.c;
    const ancho = Math.hypot(e.lineal[0], e.lineal[1]);
    const avance = blanco ? (r && (!huecos.length || e.invisible) ? font.advanceGlyph(gid ?? 0) * ancho : espacio(e)) : gid === undefined ? 0 : font.advanceGlyph(gid) * ancho;
    return { c: it.c, viejo: r ? null : it.viejo, estilo: e, gid, avance: avance * factor, font, dx: 0, dy: 0 };
  });
  if (resultado.faltantes) throw new Error(`No tengo una letra que pueda escribir: ${resultado.faltantes}`);

  // Reparte las piezas en líneas.
  const L = bloque.lineas, der = Math.max(...L.map(l => l.rect[2])), izq = Math.min(...L.map(l => l.rect[0]));
  const inicioPrimera = L[0].chars[0].origen;
  const salto = L.length > 1 ? mediana(L.slice(1).map((l, i) => l.chars[0].origen[1] - L[i].chars[0].origen[1]).filter(x => x > 0.5).concat(L[0].chars[0].estilo.tam * 1.2).slice(0, Math.max(1, L.length - 1))) * factor : L[0].chars[0].estilo.tam * 1.2 * factor;
  const filas: Pieza[][] = [[]];
  if (!esParrafo) filas[0] = piezas;
  else {
    const xInicio = (i: number) => i < L.length ? L[i].chars[0].origen[0] : L.length > 1 ? L[L.length - 1].chars[0].origen[0] : izq;
    let ancho = 0, i = 0;
    const tope = L.length === 1 ? Math.max(der, page.getBounds()[2] - izq) : der + 0.5;
    while (i < piezas.length) {
      if (piezas[i].c === '\n') { filas.push([]); ancho = 0; i++; continue; }
      let j = i;
      while (j < piezas.length && !/\s/.test(piezas[j].c)) j++;
      const palabra = piezas.slice(i, j), w = palabra.reduce((s, p) => s + p.avance, 0);
      if (palabra.length) {
        if (ancho > 0 && xInicio(filas.length - 1) + ancho + w > tope) {
          while (filas.at(-1)!.length && /\s/.test(filas.at(-1)!.at(-1)!.c)) filas.at(-1)!.pop();
          filas.push([]); ancho = 0;
        }
        filas.at(-1)!.push(...palabra); ancho += w; i = j;
      } else { if (filas.at(-1)!.length) { filas.at(-1)!.push(piezas[i]); ancho += piezas[i].avance; } i++; }
    }
  }

  // Alineación original del párrafo.
  let alin: 'izq' | 'centro' | 'der' | 'justo' = 'izq';
  if (esParrafo && L.length > 1) {
    const tol = 1.5, igual = (xs: number[]) => Math.max(...xs) - Math.min(...xs) < tol;
    const izqs = L.map(l => l.rect[0]), ders = L.map(l => l.rect[2]);
    if (igual(izqs) || (L.length > 2 && igual(izqs.slice(1)))) alin = L.length > 2 && igual(ders.slice(0, -1)) ? 'justo' : 'izq';
    else if (igual(izqs.map((x, i) => x + ders[i]))) alin = 'centro';
    else if (igual(ders)) alin = 'der';
  }

  const base = L[0];
  // Un título centrado en la página sigue centrado aunque cambie de largo.
  const hoja = page.getBounds();
  const centrada = !esParrafo && horizontal(base) && Math.abs(base.rect[0] + base.rect[2] - hoja[0] - hoja[2]) < 4 &&
    !lec.lineas.some(l => l !== base && Math.abs(l.rect[0] - base.rect[0]) < 1.5);
  const colocadas: { p: Pieza; x: number; y: number }[] = [];
  let finMax = -Infinity, yMax = 0;
  filas.forEach((fila, i) => {
    const l = esParrafo ? L[Math.min(i, L.length - 1)] : base;
    let o: Punto = [...l.chars[0].origen] as Punto;
    if (esParrafo && (i >= L.length || factor !== 1)) o = [o[0], (factor !== 1 ? inicioPrimera[1] + i * salto : o[1] + (i - L.length + 1) * salto)];
    const ancho = fila.reduce((s, p) => s + p.avance, 0);
    let extra = 0;
    if (centrada) o[0] = (base.rect[0] + base.rect[2]) / 2 - ancho / 2;
    if (alin === 'centro') o[0] = (izq + der) / 2 - ancho / 2;
    else if (alin === 'der') o[0] = der - ancho;
    else if (alin === 'justo' && i < filas.length - 1) {
      const n = fila.filter(p => /\s/.test(p.c)).length, falta = der - o[0] - ancho;
      if (n && falta > 0 && falta / n < l.chars[0].estilo.tam) extra = falta / n;
    }
    let t = 0;
    for (const p of fila) {
      // En una línea suelta, lo que está antes del cambio no se mueve ni un punto.
      colocadas.push({ p, x: o[0] + t * l.dir[0] - p.dy * l.dir[1], y: o[1] + t * l.dir[1] + p.dy * l.dir[0] });
      t += p.avance + (/\s/.test(p.c) ? extra : 0);
    }
    finMax = Math.max(finMax, o[0] + t * l.dir[0]);
    yMax = Math.max(yMax, o[1]);
  });
  const limites = page.getBounds();
  resultado.seSale = finMax > limites[2] - 2 || yMax > limites[3] - 2;
  if (nuevo) {
    const caja: Rect = [Math.min(...colocadas.map(c => c.x)), base.rect[1], finMax, yMax + base.chars[0].estilo.tam * 0.25];
    const propias = new Set(L);
    resultado.seMonta = lec.lineas.some(l => !propias.has(l) && horizontal(l) && horizontal(base) &&
      l.rect[0] < caja[2] - 1 && l.rect[2] > caja[0] + 1 && l.rect[1] + (l.rect[3] - l.rect[1]) * 0.3 < caja[3] && l.rect[3] - (l.rect[3] - l.rect[1]) * 0.3 > caja[1] &&
      // solo cuenta si antes no se tocaban
      !(l.rect[0] < bloque.rect[2] && l.rect[2] > bloque.rect[0] && l.rect[1] + 2 < bloque.rect[3] && l.rect[3] - 2 > bloque.rect[1]));
  }

  quitarLetras(page, L, escaneado);

  const inv = mupdf.Matrix.invert(page.getTransform());
  const usadas = new Map<mupdf.Font, { nombre: string; usados: Map<number, string> }>();
  let ops = '';
  if (colores) {
    const f = colores.fondo.map(n4).join(' ');
    for (const l of L) ops += `${f} rg ${rutaRect(cajaTinta(l), inv)} f\n`;
  }
  ops += 'BT\n';
  let ultimo = '';
  const alfas: Efectos = {}, conAlfa = colocadas.some(c => c.p.estilo.alfa < 0.999 || c.p.estilo.mezcla !== 'Normal');
  const efecto = (e: Estilo) => { const n = `EdA${Math.round(e.alfa * 1000)}${e.mezcla}`; alfas[n] = { alfa: e.alfa, mezcla: e.mezcla }; return n; };
  for (let i = 0; i < colocadas.length; i++) {
    const { p, x, y } = colocadas[i];
    if (p.gid === undefined) continue;
    let uf = usadas.get(p.font);
    if (!uf) usadas.set(p.font, (uf = { nombre: nombreRecurso(page, usadas.size), usados: new Map() }));
    let uni = p.c;
    for (let k = i + 1; colocadas[k]?.p.viejo?.pegado; k++) uni += colocadas[k].p.c;
    uf.usados.set(p.gid, uni);
    const color = (cambio.color ?? colores?.tinta ?? p.estilo.color).map(n4).join(' ');
    const e = p.estilo.lineal.map(v => v * factor);
    const m = mupdf.Matrix.concat([e[0], e[1], e[2], e[3], x, y], inv);
    const cab = `/${uf.nombre} 1 Tf ${color} rg\n${conAlfa ? `/${efecto(p.estilo)} gs\n` : ''}`;
    if (cab !== ultimo) { ops += cab; ultimo = cab; }
    ops += `${m.map(n4).join(' ')} Tm <${p.gid.toString(16).padStart(4, '0')}> Tj\n`;
  }
  ops += 'ET\n';
  const fuentes: Record<string, mupdf.PDFObject> = {};
  for (const [font, { nombre, usados }] of usadas) fuentes[nombre] = incrustar(doc, font, usados);
  // El texto sigue en su capa: si se apaga, también se apaga lo editado.
  const nombreCapa = L[0].chars[0].estilo.capa;
  if (nombreCapa) ops = enCapa(doc, page, nombreCapa, ops);
  if (usadas.size || colores) agregarContenido(doc, page, ops, fuentes, alfas);
  return resultado;
}

const n4 = (v: number) => (Math.abs(v) < 5e-5 ? '0' : v.toFixed(4).replace(/\.?0+$/, ''));
/** Lo que ocupa la tinta de una línea escaneada, sin meterse en las de arriba y abajo. */
const cajaTinta = (l: Linea): Rect => { const y = l.chars[0].origen[1], t = tamComun(l.chars); return [l.rect[0] - 1, y - t * 0.82, l.rect[2] + 1, y + t * 0.25]; };
const rutaRect = (r: Rect, inv: mupdf.Matrix) => {
  const [a, b, c, d] = mupdf.Rect.transform(r, inv);
  return `${n4(a)} ${n4(b)} ${n4(c - a)} ${n4(d - b)} re`;
};

/** Franja delgada en el centro de una letra: así nunca alcanza a las vecinas. */
export function franja(q: mupdf.Quad): mupdf.Quad {
  const mezcla = (a: number, b: number, f: number) => a + (b - a) * f;
  const cx = [mezcla(q[0], q[2], .35), mezcla(q[0], q[2], .65), mezcla(q[4], q[6], .35), mezcla(q[4], q[6], .65)];
  const cy = [mezcla(q[1], q[3], .35), mezcla(q[1], q[3], .65), mezcla(q[5], q[7], .35), mezcla(q[5], q[7], .65)];
  return [
    mezcla(cx[0], cx[2], .45), mezcla(cy[0], cy[2], .45), mezcla(cx[1], cx[3], .45), mezcla(cy[1], cy[3], .45),
    mezcla(cx[0], cx[2], .6), mezcla(cy[0], cy[2], .6), mezcla(cx[1], cx[3], .6), mezcla(cy[1], cy[3], .6),
  ];
}
/** Borra del PDF solo las letras de esas líneas, sin tocar fondos ni las líneas vecinas. */
function quitarLetras(page: mupdf.PDFPage, lineas: Linea[], conImagen: boolean) {
  const quads: mupdf.Quad[] = [];
  for (const l of lineas) for (const c of l.chars) quads.push(franja(c.quad));
  const P = mupdf.PDFPage, enlaces = page.getLinks().map(e => ({ r: e.getBounds(), uri: e.getURI() }));
  const antes: mupdf.PDFObject[] = [], lista = page.getObject().get('Annots');
  if (lista.isArray()) lista.forEach(x => { antes.push(x); });
  const a = page.createAnnotation('Redact');
  a.setQuadPoints(quads);
  a.applyRedaction(0, P.REDACT_IMAGE_NONE, P.REDACT_LINE_ART_NONE, P.REDACT_TEXT_REMOVE);
  if (conImagen) for (const l of lineas) { const f = page.createAnnotation('Redact'); f.setRect(cajaTinta(l)); f.applyRedaction(0, P.REDACT_IMAGE_PIXELS, P.REDACT_LINE_ART_NONE, P.REDACT_TEXT_NONE); }
  // El motor quita los enlaces que toca: se vuelven a poner.
  const clave = (r: Rect, u: string) => r.map(Math.round).join() + u, siguen = new Set(page.getLinks().map(e => clave(e.getBounds(), e.getURI())));
  for (const e of enlaces) if (!siguen.has(clave(e.r, e.uri))) page.createLink(e.r, e.uri);
  // También quita los cuadros de texto agregados que toca: vuelven a su lugar.
  const quedan: mupdf.PDFObject[] = [], ahora = page.getObject().get('Annots');
  if (ahora.isArray()) ahora.forEach(x => { quedan.push(x); });
  const ids = new Set(quedan.filter(x => x.isIndirect()).map(x => x.asIndirect()));
  const perdidos = antes.filter(x => x.isIndirect() && !ids.has(x.asIndirect()) && x.get('Subtype').isName() && x.get('Subtype').asName() === 'FreeText');
  if (!perdidos.length) return;
  const nueva = page.getObject().get('Annots').isArray() ? page.getObject().get('Annots') : null, todos = [...antes.filter(x => perdidos.includes(x) || (x.isIndirect() && ids.has(x.asIndirect())))];
  const puestos = new Set(todos.map(x => x.asIndirect()));
  for (const x of quedan) if (!x.isIndirect() || !puestos.has(x.asIndirect())) todos.push(x);
  if (nueva) while (nueva.length) nueva.delete(0);
  const destino = nueva ?? page.getObject().put('Annots', []);
  for (const x of todos) destino.push(x);
}

function nombreRecurso(page: mupdf.PDFPage, i: number) {
  const f = page.getObject().getInheritable('Resources').get('Font');
  let n = i;
  while (!f.isNull() && !f.get(`Ed${n}`).isNull()) n += 50;
  return `Ed${n}`;
}

function enCapa(doc: mupdf.PDFDocument, page: mupdf.PDFPage, nombre: string, ops: string) {
  const ocgs = doc.getTrailer().get('Root', 'OCProperties', 'OCGs'); let capa: mupdf.PDFObject | null = null;
  if (ocgs.isArray()) ocgs.forEach(g => { if (!capa && g.get('Name').isString() && g.get('Name').asString() === nombre) capa = g; });
  if (!capa) return ops;
  const obj = page.getObject(), copia = (o: mupdf.PDFObject) => { const d = doc.newDictionary(); if (o.isDictionary()) o.forEach((v, k) => { d.put(k as string, v); }); return d; };
  const rec = copia(obj.getInheritable('Resources')), ps = copia(rec.get('Properties')); let n = 0; while (!ps.get(`EdC${n}`).isNull()) n++;
  ps.put(`EdC${n}`, capa); rec.put('Properties', ps); obj.put('Resources', rec);
  return `/OC /EdC${n} BDC\n${ops}EMC\n`;
}
type Efectos = Record<string, { alfa: number; mezcla: string }>;
/** Añade dibujo encima de la página, aislado de lo que ya había. */
export function agregarContenido(doc: mupdf.PDFDocument, page: mupdf.PDFPage, ops: string, fuentes: Record<string, mupdf.PDFObject>, alfas: Efectos = {}) {
  const obj = page.getObject();
  // Copia propia de los recursos: varias páginas pueden compartir los mismos.
  const copia = (o: mupdf.PDFObject) => {
    const d = doc.newDictionary();
    if (o.isDictionary()) o.forEach((v, k) => { d.put(k as string, v); });
    return d;
  };
  const rec = copia(obj.getInheritable('Resources'));
  const fs = copia(rec.get('Font'));
  for (const [n, r] of Object.entries(fuentes)) fs.put(n, r);
  rec.put('Font', fs);
  if (Object.keys(alfas).length) { const g = copia(rec.get('ExtGState')); for (const [n, a] of Object.entries(alfas)) g.put(n, doc.addObject({ Type: doc.newName('ExtGState'), ca: a.alfa, CA: a.alfa, BM: doc.newName(a.mezcla) })); rec.put('ExtGState', g); }
  obj.put('Resources', rec);
  const previo = obj.get('Contents'), arr = doc.newArray();
  arr.push(doc.addStream('q\n', {}));
  if (previo.isArray()) previo.forEach(v => { arr.push(v); });
  else if (!previo.isNull()) arr.push(previo);
  arr.push(doc.addStream(`\nQ\nq\n${ops}Q\n`, {}));
  obj.put('Contents', arr);
}

/** Color del papel y de la tinta en una zona escaneada. */
function muestrearColores(page: mupdf.PDFPage, r: Rect): { fondo: RGB; tinta: RGB } {
  const pix = page.toPixmap(mupdf.Matrix.scale(2, 2), mupdf.ColorSpace.DeviceRGB, false, false);
  const W = pix.getWidth(), H = pix.getHeight(), s = pix.getStride(), px = pix.getPixels();
  const m: RGB[] = [];
  for (let y = Math.max(0, Math.floor(r[1] * 2)); y < Math.min(H, r[3] * 2); y++)
    for (let x = Math.max(0, Math.floor(r[0] * 2)); x < Math.min(W, r[2] * 2); x++) { const i = y * s + x * 3; m.push([px[i], px[i + 1], px[i + 2]]); }
  pix.destroy();
  if (!m.length) return { fondo: [1, 1, 1], tinta: [0, 0, 0] };
  m.sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]);
  const en = (f: number) => m[Math.min(m.length - 1, Math.floor(m.length * f))].map(v => v / 255) as RGB;
  return { fondo: en(0.75), tinta: en(0.03) };
}

/** Pone el texto reconocido, invisible, exactamente encima de la imagen. */
export function ponerTextoReconocido(doc: mupdf.PDFDocument, page: mupdf.PDFPage, lineas: LineaOCR[]) {
  const font = new mupdf.Font('Helvetica'), inv = mupdf.Matrix.invert(page.getTransform()), usados = new Map<number, string>();
  let ops = 'BT\n3 Tr\n/EdOCR 1 Tf\n';
  for (const { rect, base: y, palabras } of lineas) {
    const tam = Math.max(4, (rect[3] - rect[1]) / 0.95);
    palabras.forEach((p, i) => {
      const sig = palabras[i + 1];
      const gids = [...p.texto].map(c => ({ c, g: font.encodeCharacter(c.codePointAt(0)!) })).filter(x => x.g > 0);
      const w = gids.reduce((s, x) => s + font.advanceGlyph(x.g), 0);
      if (!w) return;
      const h = (p.rect[2] - p.rect[0]) / w;
      let x = p.rect[0];
      const pone = (g: number, c: string, hx: number) => {
        usados.set(g, c);
        ops += `${mupdf.Matrix.concat([hx, 0, 0, -tam, x, y], inv).map(n4).join(' ')} Tm <${g.toString(16).padStart(4, '0')}> Tj\n`;
      };
      for (const { c, g } of gids) { pone(g, c, h); x += font.advanceGlyph(g) * h; }
      if (sig && sig.rect[0] > x) { const g = font.encodeCharacter(32); pone(g, ' ', (sig.rect[0] - x) / font.advanceGlyph(g)); }
    });
  }
  agregarContenido(doc, page, ops + 'ET\n', { EdOCR: incrustar(doc, font, usados) });
}
