import * as mupdf from 'mupdf';
import type { BuscadorLetras } from './tipos';

export const nombreLimpio = (n: string) => n.replace(/^[A-Z]{6}\+/, '');
export const esRecortada = (n: string) => /^[A-Z]{6}\+/.test(n);
const simple = (n: string) => nombreLimpio(n).toLowerCase().replace(/[^a-z0-9]/g, '');

export const esNegrita = (f: mupdf.Font) => f.isBold() || /bold|black|heavy|semibold|demi/i.test(f.getName());
export const esCursiva = (f: mupdf.Font) => f.isItalic() || /italic|oblique/i.test(f.getName());

/** Familia real de la letra: "ABCDEF+Arial-BoldMT" -> "arial"; "Arial-Black" -> "arialblack". */
export function familia(nombre: string): string {
  return simple(nombre).replace(/(psmt|mt|ps)$/, '')
    .replace(/(bold|italic|oblique|regular|(?<!new)roman)+(mt)?$/g, '')
    .replace(/(psmt|mt|ps)$/, '');
}

export interface Reemplazo { font: mupdf.Font; nombre: string; identica: boolean }

const cache = new Map<string, Promise<Reemplazo>>();

export function buscarReemplazo(original: mupdf.Font, buscar: BuscadorLetras | null): Promise<Reemplazo> {
  const nombre = original.getName();
  const n = esNegrita(original), c = esCursiva(original), fam = familia(nombre);
  const serif = original.isSerif() || /times|georgia|garamond|cambria|serif|book|roman/i.test(nombre);
  const mono = original.isMono() || /courier|mono|consol/i.test(nombre);
  const clave = [fam, n, c, serif, mono, !!buscar].join('|');
  let r = cache.get(clave);
  if (!r) cache.set(clave, (r = resolver(fam, n, c, serif, mono, buscar)));
  return r;
}

async function resolver(fam: string, n: boolean, c: boolean, serif: boolean, mono: boolean, buscar: BuscadorLetras | null): Promise<Reemplazo> {
  const parecida = mono ? 'couriernew' : serif && !/arial|helvetica|sans/.test(fam) ? 'timesnewroman' : 'arial';
  const alias: Record<string, string> = { times: 'timesnewroman', helvetica: 'arial', courier: 'couriernew', trebuchet: 'trebuchetms' };
  const PESO = /(semibold|semi|demi|medium|light|black|heavy|thin)+$/, sinPeso = fam.replace(PESO, '');
  if (buscar) {
    // Los grosores especiales (Black, Light…) son un archivo propio, no una negrita.
    if (sinPeso !== fam) {
      const datos = await buscar(fam, false, c).catch(() => null);
      if (datos) try { return { font: new mupdf.Font(fam, datos), nombre: fam, identica: true }; } catch { /* sigue */ }
    }
    for (const f of new Set([fam, sinPeso, alias[sinPeso] ?? '', parecida])) {
      if (!f) continue;
      const datos = await buscar(f, n, c).catch(() => null);
      if (!datos) continue;
      try { return { font: new mupdf.Font(f, datos), nombre: f, identica: f === fam }; } catch { /* sigue con la próxima */ }
    }
  }
  const base = mono ? 'Courier' : parecida === 'timesnewroman' ? 'Times' : 'Helvetica';
  const sufijo = base === 'Times'
    ? (n && c ? '-BoldItalic' : n ? '-Bold' : c ? '-Italic' : '-Roman')
    : (n && c ? '-BoldOblique' : n ? '-Bold' : c ? '-Oblique' : '');
  return { font: new mupdf.Font(base + sufijo), nombre: base, identica: false };
}

/** Mete la letra en el PDF y deja anotado qué carácter es cada dibujo, para poder copiar y buscar el texto. */
export function incrustar(doc: mupdf.PDFDocument, font: mupdf.Font, usados: Map<number, string>): mupdf.PDFObject {
  // addFont devuelve siempre el mismo objeto para la misma letra: se copia para no
  // pisar la tabla de caracteres de una edición anterior.
  const comun = doc.addFont(font), propia = doc.newDictionary();
  comun.forEach((v, k) => { propia.put(k as string, v); });
  const ref = doc.addObject(propia);
  const hex = (t: string) => [...Array(t.length).keys()].map(i => t.charCodeAt(i).toString(16).padStart(4, '0')).join('');
  const pares = [...usados].map(([g, t]) => `<${g.toString(16).padStart(4, '0')}> <${hex(t)}>`);
  let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo <</Registry(Adobe)/Ordering(UCS)/Supplement 0>> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n';
  for (let i = 0; i < pares.length; i += 100) {
    const grupo = pares.slice(i, i + 100);
    cmap += `${grupo.length} beginbfchar\n${grupo.join('\n')}\nendbfchar\n`;
  }
  cmap += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
  ref.put('ToUnicode', doc.addStream(cmap, {}));
  return ref;
}
