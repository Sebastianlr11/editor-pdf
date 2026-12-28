import fs from 'node:fs';
import * as mupdf from 'mupdf';
import type { BuscadorLetras } from '../src/motor/tipos';
import { crearBuscador } from '../servidor/letras.mjs';
export const ejemplo = (n: string) => new Uint8Array(fs.readFileSync(new URL(`./ejemplos/${n}`, import.meta.url)));
const busca = crearBuscador();
export const letras: BuscadorLetras = async (f, n, c) => { const r = busca(f, n, c); return r ? new Uint8Array(fs.readFileSync(r)) : null; };
export const abrir = (b: Uint8Array) => mupdf.Document.openDocument(b, 'application/pdf').asPDF()!;
export const textoDe = (b: Uint8Array, p = 0) => abrir(b).loadPage(p).toStructuredText('').asText();
export const foto = (n: string, b: Uint8Array, p = 0) => { if (!process.env.FOTOS) return; fs.mkdirSync(process.env.FOTOS, { recursive: true }); fs.writeFileSync(`${process.env.FOTOS}/${n}.png`, abrir(b).loadPage(p).toPixmap(mupdf.Matrix.scale(1.6, 1.6), mupdf.ColorSpace.DeviceRGB, false, true).asPNG()); };
/** Página de papel escaneado: solo una foto, sin texto. */
export function escaneado(): Uint8Array {
  const pix = abrir(ejemplo('completo.pdf')).loadPage(1).toPixmap(mupdf.Matrix.scale(3, 3), mupdf.ColorSpace.DeviceRGB, false, false);
  const d = new mupdf.PDFDocument();
  d.insertPage(-1, d.addPage([0, 0, 612, 792], 0, { XObject: { I: d.addImage(new mupdf.Image(pix)) } }, 'q 612 0 0 792 0 0 cm /I Do Q'));
  return d.saveToBuffer('').asUint8Array().slice();
}
/** Copia guardada en ejemplos/formulario.pdf para la prueba de pantalla. */
export function formulario(): Uint8Array {
  const d = new mupdf.PDFDocument();
  const helv = d.addSimpleFont(new mupdf.Font('Helvetica'));
  const pag = d.addPage([0, 0, 400, 300], 0, { Font: { Helv: helv } }, 'BT /Helv 12 Tf 20 262 Td (Nombre:) Tj ET');
  d.insertPage(-1, pag);
  const p = d.findPage(0), cuadro = (on: string) => d.addStream(on, { Type: d.newName('XObject'), Subtype: d.newName('Form'), BBox: [0, 0, 14, 14] });
  const t = d.addObject({ Type: d.newName('Annot'), Subtype: d.newName('Widget'), FT: d.newName('Tx'), T: d.newString('nombre'), Rect: [80, 250, 300, 275], F: 4, DA: d.newString('/Helv 12 Tf 0 g'), P: p });
  const c = d.addObject({ Type: d.newName('Annot'), Subtype: d.newName('Widget'), FT: d.newName('Btn'), T: d.newString('acepto'), Rect: [80, 210, 94, 224], F: 4, AS: d.newName('Off'), V: d.newName('Off'), AP: { N: { Si: cuadro('0 0 14 14 re f'), Off: cuadro('0 0 14 14 re S') } }, P: p });
  const l = d.addObject({ Type: d.newName('Annot'), Subtype: d.newName('Widget'), FT: d.newName('Ch'), Ff: 1 << 17, T: d.newString('ciudad'), Opt: [d.newString('Cali'), d.newString('Pasto')], Rect: [80, 170, 200, 190], F: 4, DA: d.newString('/Helv 12 Tf 0 g'), P: p });
  p.put('Annots', [t, c, l]);
  d.getTrailer().get('Root').put('AcroForm', { Fields: [t, c, l], DR: { Font: { Helv: helv } }, DA: d.newString('/Helv 12 Tf 0 g') });
  return d.saveToBuffer('').asUint8Array().slice();
}

export const pagina = (d: mupdf.PDFDocument, i = 0) => d.loadPage(i) as mupdf.PDFPage;
