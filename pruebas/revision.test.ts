// Un caso por cada problema que encontró la revisión de código.
import { describe, expect, it } from 'vitest';
import * as mupdf from 'mupdf';
import { Documento } from '../src/motor/documento';
import { familia } from '../src/motor/letras';
import { abrir, ejemplo, formulario, foto, letras, pagina, textoDe } from './ayudas';

const bytes = (d: mupdf.PDFDocument) => d.saveToBuffer('').asUint8Array().slice();
const abre = (b: Uint8Array) => Documento.abrir(b, undefined, letras);
function hacerPDF(ops: string, giro: 0 | 90 | 180 | 270 = 0, prep?: (d: mupdf.PDFDocument) => void) {
  const d = new mupdf.PDFDocument(); d.insertPage(-1, d.addPage([0, 0, 400, 400], giro, { Font: { F: d.addSimpleFont(new mupdf.Font('Helvetica')) } }, ops)); prep?.(d); return bytes(d);
}
const lineas = (...ts: string[]) => 'BT /F 12 Tf 50 300 Td 12 TL ' + ts.map(t => `(${t}) Tj T*`).join(' ') + ' ET';
const pixel = (b: Uint8Array, x: number, y: number) => { const p = abrir(b).loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false), i = Math.round(y) * p.getStride() + Math.round(x) * 3; return [...p.getPixels().slice(i, i + 3)]; };
const tapar = (d: Documento, q: string) => { d.marcarTapado(d.buscarTexto(q), true); return d.aplicarTapados(); };
const edita = (d: Documento, t: string, nuevo: string, tam?: number) => { const l = d.textos(0).flatMap(b => b.lineas).find(l => l.texto.includes(t))!; return d.cambiarTexto({ pagina: 0, modo: 'linea', id: l.id, original: l.texto, nuevo, tam }); };

describe('formularios', () => {
  it('siguen vivos al ordenar, quitar y separar', () => {
    const d = abre(formulario()); d.paginaBlanca(1); d.ordenar([1, 0]);
    const f = (b: Uint8Array) => abrir(b).getTrailer().get('Root', 'AcroForm', 'Fields');
    expect(f(d.guardar(false)).length).toBe(3); d.llenarCampo(1, 0, 'Ana'); expect(d.campos(1)[0].valor).toBe('Ana');
    expect(f(d.extraer([1])).length).toBe(3); expect(f(d.extraer([0])).isNull()).toBe(true);
  });
  it('una lista guarda el código y muestra el nombre', () => {
    const m = abrir(formulario()), w = m.findPage(0).get('Annots').get(2); w.put('Opt', [[m.newString('CO'), m.newString('Colombia')], [m.newString('PE'), m.newString('Peru')]]);
    const d = abre(bytes(m)); expect(d.campos(0)[2].opciones).toEqual([{ nombre: 'Colombia', valor: 'CO' }, { nombre: 'Peru', valor: 'PE' }]);
    d.llenarCampo(0, 2, 'PE'); expect(d.campos(0)[2].valor).toBe('PE'); const b = d.guardar(false); foto('lista', b);
    expect(abrir(b).findPage(0).get('Annots').get(2).get('V').asString()).toBe('PE');
    expect(abrir(b).findPage(0).get('Annots').get(2).get('AP', 'N').readStream().asString()).not.toContain('(PE)');
  });
});
describe('tapar', () => {
  it('no borra las líneas vecinas ni el fondo', () => {
    const d = abre(hacerPDF('0.8 1 0.8 rg 0 0 400 400 re f 0 g ' + lineas('linea arriba', 'cedula 12345', 'linea abajo'))); expect(tapar(d, '12345').quedan).toBe(0);
    const b = d.guardar(false); foto('vecinas', b); const t = textoDe(b); expect(t).toContain('linea arriba'); expect(t).toContain('linea abajo'); expect(t).toContain('cedula'); expect(t).not.toContain('12345');
    expect(pixel(b, 10, 10)[0]).toBeLessThan(230);
  });
  it('un trazo que podría ser una firma sí se borra', () => {
    const d = abre(hacerPDF('2 w 100 100 m 150 160 200 40 250 100 c S')); d.marcarTapado([{ pagina: 0, rects: [[120, 270, 160, 330]] }]); d.aplicarTapados();
    expect(pixel(d.guardar(false), 235, 303).every(v => v > 200)).toBe(true); const c = abrir(d.guardar(false)).findPage(0).get('Contents'); expect((c.isArray() ? c.get(0) : c).readStream().asString()).not.toMatch(/ c\s/);
  });
  it('más de 500 apariciones en una página', () => {
    const d = abre(hacerPDF('BT /F 4 Tf 5 390 Td 5 TL ' + Array(60).fill(`(${'dato9 '.repeat(15)}) Tj T*`).join(' ') + ' ET')); expect(d.buscarTexto('dato9').length).toBe(900); tapar(d, 'dato9'); expect(textoDe(d.guardar(false))).not.toContain('dato9');
  });
  it('limpia título e índice, y avisa si el dato sigue en otra parte', () => {
    const d = abre(hacerPDF(lineas('Cliente SECRETO', 'Otra vez SECRETO'), 0, m => { m.setMetaData('info:Title', 'Contrato SECRETO'); m.outlineIterator().insert({ title: 'Cliente SECRETO', uri: '#page=1', open: false }); }));
    d.marcarTapado([d.buscarTexto('SECRETO')[0]], true); expect(d.aplicarTapados().quedan).toBe(1); expect(tapar(d, 'SECRETO').quedan).toBe(0);
    const m = abrir(d.guardar(false)); expect(m.getMetaData('info:Title') ?? '').not.toContain('SECRETO'); expect(JSON.stringify(m.loadOutline())).not.toContain('SECRETO'); expect(JSON.stringify(m.loadOutline())).toContain('tapado');
  });
});
describe('agregar', () => {
  it.each([0, 90, 180, 270] as const)('la firma queda derecha con la página girada %i', giro => {
    const p = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 60, 40], false), px = p.getPixels(), s = p.getStride(); for (let y = 0; y < 40; y++) for (let x = 0; x < 60; x++) { const r = y < 20; px[y * s + x * 3] = r ? 255 : 0; px[y * s + x * 3 + 1] = x < 30 ? 0 : 120; px[y * s + x * 3 + 2] = r ? 0 : 255; }
    const d = abre(hacerPDF('', giro)); d.agregarImagen(0, [100, 100, 160, 140], p.asPNG().slice());
    for (const b of [d.guardar(false), d.guardar(true)]) { const a = pixel(b, 110, 108), z = pixel(b, 150, 132); expect(a[0]).toBeGreaterThan(200); expect(a[1]).toBeLessThan(60); expect(z[2]).toBeGreaterThan(200); expect(z[1]).toBeGreaterThan(60); }
  });
  it('un texto junto al borde no sale cortado', () => {
    const d = abre(hacerPDF('')); d.agregarTexto(0, [340, 380, 400, 400], 'Valentina Rojas Garcia Perez', 14, [0, 0, 0]); d.agregarTexto(0, [10, 10, 60, 30], 'palabra '.repeat(30), 14, [0, 0, 0]);
    const b = d.guardar(true); foto('borde', b); const t = textoDe(b).replace(/\s+/g, ' '); expect(t).toContain('Valentina Rojas Garcia Perez'); expect(t.match(/palabra/g)!.length).toBe(30);
    expect(d.objetos(0).every(o => o.rect[0] >= 0 && o.rect[2] <= 400 && o.rect[3] <= 401)).toBe(true);
  });
  it('el comentario de un resaltado no se pierde al fijar', () => {
    const m = abrir(hacerPDF(lineas('hola mundo'))), a = pagina(m).createAnnotation('Highlight'); a.setQuadPoints([[50, 90, 90, 90, 50, 102, 90, 102]]); a.setContents('COMENTARIO JEFE'); a.update();
    expect(abre(abre(bytes(m)).guardar(true)).objetos(0).map(o => o.texto)).toEqual(['COMENTARIO JEFE']);
  });
});
describe('texto', () => {
  it('editar conserva el enlace', async () => { const m = abrir(hacerPDF(lineas('Visita ejemplo'))); m.loadPage(0).createLink([50, 88, 130, 104], 'https://ejemplo.com/'); const d = abre(bytes(m)); await edita(d, 'Visita', 'Visita ejemplos'); expect(abrir(d.guardar(true)).loadPage(0).getLinks().map(l => l.getURI())).toEqual(['https://ejemplo.com/']); });
  it('el tamaño se calcula con el resto de la línea, no con el superíndice', async () => { const d = abre(hacerPDF('BT /F 6 Tf 50 304 Td (1) Tj /F 12 Tf 4 -4 Td (Nota de texto normal) Tj ET')); const l = d.textos(0)[0].lineas[0]; expect(l.tam).toBe(12); await edita(d, 'Nota', l.texto, 14); expect(d.textos(0)[0].lineas[0].tam).toBeCloseTo(14, 0); });
  it('escaneado: cambiar una línea no borra las vecinas', async () => {
    const pix = abrir(hacerPDF(lineas('uno dos tres', 'cuatro cinco seis', 'siete ocho nueve'))).loadPage(0).toPixmap(mupdf.Matrix.scale(3, 3), mupdf.ColorSpace.DeviceRGB, false), m = new mupdf.PDFDocument();
    m.insertPage(-1, m.addPage([0, 0, 400, 400], 0, { XObject: { I: m.addImage(new mupdf.Image(pix)) } }, 'q 400 0 0 400 0 0 cm /I Do Q'));
    const d = abre(bytes(m)); d.ponerLectura(0, ['uno dos tres', 'cuatro cinco seis', 'siete ocho nueve'].map((t, i) => ({ rect: [50, 91 + i * 12, 140, 102.4 + i * 12] as [number, number, number, number], base: 100 + i * 12, palabras: t.split(' ').map((x, k) => ({ texto: x, rect: [50 + k * 32, 91 + i * 12, 78 + k * 32, 102.4 + i * 12] as [number, number, number, number] })) })));
    await edita(d, 'cuatro', 'cuatro cinco 66'); const b = d.guardar(false); foto('ocr-vecinas', b); const t = textoDe(b); for (const x of ['uno dos tres', 'cuatro cinco 66', 'siete ocho nueve']) expect(t).toContain(x);
  });
  it('un escaneado con pie de página también se detecta, y no se lee dos veces', () => {
    const pix = abrir(ejemplo('completo.pdf')).loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false), m = new mupdf.PDFDocument(); m.insertPage(-1, m.addPage([0, 0, 400, 400], 0, { Font: { F: m.addSimpleFont(new mupdf.Font('Helvetica')) }, XObject: { I: m.addImage(new mupdf.Image(pix)) } }, 'q 400 0 0 400 0 0 cm /I Do Q BT /F 8 Tf 20 10 Td (Escaneado con CamScanner) Tj ET'));
    const d = abre(bytes(m)); expect(d.necesitaLectura()).toEqual([0]); d.ponerLectura(0, [{ rect: [20, 382, 120, 392], base: 390, palabras: [{ texto: 'Escaneado', rect: [20, 382, 120, 392] }] }, { rect: [50, 50, 120, 62], base: 60, palabras: [{ texto: 'Hola', rect: [50, 50, 120, 62] }] }]);
    expect(textoDe(d.guardar(false)).match(/Escaneado/g)!.length).toBe(1); expect(d.necesitaLectura()).toEqual([]);
  });
  it('reconoce la familia de la letra', () => { expect(['ABCDEF+Arial-Black', 'TimesNewRomanPSMT', 'TimesNewRomanPS-BoldMT', 'ABCDEF+Arial-BoldMT', 'Times-Roman', 'Georgia-Italic', 'Calibri-Light'].map(familia)).toEqual(['arialblack', 'timesnewroman', 'timesnewroman', 'arial', 'times', 'georgia', 'calibrilight']); });
});

describe('segunda revisión', () => {
  const adjuntar = (m: mupdf.PDFDocument) => { const f = m.addObject({ Type: m.newName('Filespec'), F: m.newString('f.xml'), EF: { F: m.addStream('<id>12345678</id>', {}) } }); m.getTrailer().get('Root').put('Names', { EmbeddedFiles: { Names: [m.newString('f.xml'), f] } }); };
  const adjuntos = (b: Uint8Array) => !abrir(b).getTrailer().get('Root', 'Names', 'EmbeddedFiles').isNull();
  it.each([['vertical', '0 1 -1 0 200 100'], ['inclinado', '0.707 0.707 -0.707 0.707 100 100']])('tapar texto %s lo borra completo', (n, m) => {
    const d = abre(hacerPDF(`BT /F 12 Tf ${m} Tm (cedula 12345678 fin) Tj ET`)); expect(tapar(d, '12345678').quedan).toBe(0); const b = d.guardar(false); foto(n, b); expect(textoDe(b)).not.toMatch(/[1-8]/); expect(textoDe(b)).toContain('ced');
  });
  it('un campo repetido en otra página también se limpia', () => {
    const m = abrir(formulario()), root = m.getTrailer().get('Root'), p = m.findPage(0), t = p.get('Annots').get(0);
    m.insertPage(-1, m.addPage([0, 0, 400, 300], 0, {}, '')); const q = m.findPage(1), hijo = (pg: mupdf.PDFObject) => m.addObject({ Type: m.newName('Annot'), Subtype: m.newName('Widget'), Rect: [80, 250, 300, 275], F: 4, P: pg });
    const a = hijo(p), z = hijo(q), padre = m.addObject({ FT: m.newName('Tx'), T: m.newString('cedula'), DA: m.newString('/Helv 12 Tf 0 g'), Kids: [a, z] }); a.put('Parent', padre); z.put('Parent', padre); void t; p.put('Annots', [a]); q.put('Annots', [z]); root.get('AcroForm').put('Fields', [padre]);
    const d = abre(bytes(m)); d.llenarCampo(0, 0, '12345678'); const ve = () => { const n = abrir(d.guardar(false)).findPage(1).get('Annots').get(0).get('AP', 'N'); return n.isStream() ? n.readStream().asString() : ''; }; expect(ve()).toContain('12345678');
    d.marcarTapado([{ pagina: 0, rects: [[80, 25, 300, 50]] }]); expect(d.aplicarTapados().quedan).toBe(0); expect(ve()).not.toContain('12345678'); expect(d.campos(1)[0].valor).toBe('');
  });
  it('avisa si el valor de un campo tapado está escrito en otra parte', () => { const m = abrir(formulario()); m.insertPage(-1, m.addPage([0, 0, 400, 300], 0, { Font: { F: m.addSimpleFont(new mupdf.Font('Helvetica')) } }, lineas('dato 12345678'))); const d = abre(bytes(m)); d.llenarCampo(0, 0, '12345678'); d.marcarTapado([{ pagina: 0, rects: [[80, 25, 300, 50]] }]); expect(d.aplicarTapados().quedan).toBeGreaterThan(0); });
  it('los adjuntos se van al tapar y al separar, y siguen al ordenar', () => {
    const b = hacerPDF(lineas('id 12345678'), 0, adjuntar); expect(adjuntos(b)).toBe(true);
    const d = abre(b); d.paginaBlanca(1); d.ordenar([1, 0]); expect(adjuntos(d.guardar(false))).toBe(true); expect(adjuntos(d.extraer([0]))).toBe(false); tapar(d, '12345678'); expect(adjuntos(d.guardar(false))).toBe(false);
  });
  it('une un PDF con campos pero sin formulario', () => { const m = abrir(formulario()); m.getTrailer().get('Root').delete('AcroForm'); const d = abre(hacerPDF('')); expect(d.unir([{ datos: bytes(m), esImagen: false }], 1)).toBe(1); expect(d.campos(1).length).toBe(3); });
  it('una capa oculta sigue oculta al unir', () => {
    const o = hacerPDF('/OC /C BDC 1 0 0 rg 0 0 400 400 re f EMC', 0, m => { const g = m.addObject({ Type: m.newName('OCG'), Name: m.newString('x') }); m.findPage(0).get('Resources').put('Properties', { C: g }); m.getTrailer().get('Root').put('OCProperties', { OCGs: [g], D: { OFF: [g] } }); });
    expect(pixel(o, 50, 50)).toEqual([255, 255, 255]); const d = abre(hacerPDF('')); d.unir([{ datos: o, esImagen: false }], 0); expect(pixel(d.guardar(false), 50, 50)).toEqual([255, 255, 255]);
  });
  it('el texto transparente sigue transparente', async () => {
    const d = abre(hacerPDF('/G gs BT /F 90 Tf 20 200 Td (IIIII) Tj ET', 0, m => { m.findPage(0).get('Resources').put('ExtGState', { G: { ca: 0.2 } }); })); const oscuro = () => { const p = abrir(d.guardar(false)).loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceGray, false); return p.getPixels().reduce((a, b) => Math.min(a, b), 255); };
    const a = oscuro(); expect(a).toBeGreaterThan(180); await edita(d, 'IIIII', 'IIIIH'); expect(Math.abs(oscuro() - a)).toBeLessThan(6);
  });
  it('editar una línea no borra el cuadro de texto que está encima', async () => { const d = abre(hacerPDF(lineas('Hola mundo'))); d.agregarTexto(0, [50, 85, 120, 105], 'encima', 12, [0, 0, 0]); d.agregarNota(0, [200, 200], 'nota'); await edita(d, 'Hola', 'Hola gente'); expect(d.objetos(0).map(o => o.texto)).toEqual(['encima', 'nota']); expect(textoDe(d.guardar(true))).toContain('gente'); });
});

describe('tercera revisión', () => {
  const conCapa = (ops: string, off: boolean, extra?: (m: mupdf.PDFDocument, g: mupdf.PDFObject) => void) => hacerPDF(ops, 0, m => { const g = m.addObject({ Type: m.newName('OCG'), Name: m.newString('interna') }); m.findPage(0).get('Resources').put('Properties', { C: g }); m.getTrailer().get('Root').put('OCProperties', { OCGs: [g], D: { ON: [], OFF: off ? [g] : [] } }); extra?.(m, g); });
  const crudo = (b: Uint8Array) => { const c = abrir(b).findPage(0).get('Contents'); let s = ''; if (c.isArray()) c.forEach(x => { s += x.readStream().asString(); }); else s = c.readStream().asString(); return s; };
  const apagar = (b: Uint8Array, off: boolean) => { const m = abrir(b), p = m.getTrailer().get('Root', 'OCProperties'); p.get('D').put('OFF', off ? [p.get('OCGs').get(0)] : []); return bytes(m); };
  it('tapar también alcanza las capas apagadas, y siguen apagadas', () => {
    const d = abre(conCapa(lineas('id 12345678') + ' /OC /C BDC BT /F 12 Tf 50 300 Td (id 12345678) Tj 0 -100 Td (copia 12345678) Tj ET EMC', true)); expect(tapar(d, '12345678').quedan).toBe(1);
    const b = d.guardar(false); expect(textoDe(b)).not.toContain('copia'); const t = textoDe(apagar(b, false)); expect(t).toContain('copia'); expect(t.match(/12345678/g)!.length).toBe(1);
  });
  it('una firma en una capa apagada también se borra', () => { const d = abre(conCapa('/OC /C BDC 2 w 100 100 m 150 160 200 40 250 100 c S EMC', true)); d.marcarTapado([{ pagina: 0, rects: [[120, 270, 160, 330]] }]); d.aplicarTapados(); expect(crudo(d.guardar(false))).not.toMatch(/ c\s/); });
  it('quita enlaces que llevan el dato, limpia la opción elegida y cuenta datos cortos', () => {
    const m = abrir(hacerPDF(lineas('id 12345678', 'pin 123 x', 'pin 123 y'))); m.loadPage(0).createLink([50, 200, 90, 220], 'https://x.co/?id=12345678'); m.loadPage(0).createLink([50, 230, 90, 250], 'https://x.co/otro'); const d = abre(bytes(m));
    d.marcarTapado(d.buscarTexto('id 12345678'), true); d.aplicarTapados(); expect(abrir(d.guardar(false)).loadPage(0).getLinks().length).toBe(2);
    const e = abre(bytes(m)); tapar(e, '12345678'); expect(abrir(e.guardar(false)).loadPage(0).getLinks().map(l => l.getURI())).toEqual(['https://x.co/otro']);
    e.marcarTapado([e.buscarTexto('pin 123')[0]], true); expect(e.aplicarTapados().quedan).toBe(1);
  });
  it('tapar una firma no quita el fondo de la página', () => { const d = abre(hacerPDF('0.8 1 0.8 rg 0 0 400 400 re f 0 G 2 w 100 100 m 150 160 200 40 250 100 c S')); d.marcarTapado([{ pagina: 0, rects: [[90, 260, 260, 340]] }]); d.aplicarTapados(); const b = d.guardar(false); expect(pixel(b, 10, 10)).toEqual([204, 255, 204]); expect(crudo(b)).not.toMatch(/ c\s/); });
  it('tapar una opción no elegida conserva la respuesta', () => {
    const m = abrir(formulario()), p = m.findPage(0), ap = (n: string) => ({ N: { [n]: m.addStream('0 0 14 14 re f', { Type: m.newName('XObject'), Subtype: m.newName('Form'), BBox: [0, 0, 14, 14] }), Off: m.addStream('', { Type: m.newName('XObject'), Subtype: m.newName('Form'), BBox: [0, 0, 14, 14] }) } });
    const w = (n: string, y: number, as: string) => m.addObject({ Type: m.newName('Annot'), Subtype: m.newName('Widget'), Rect: [80, y, 94, y + 14], F: 4, AS: m.newName(as), AP: ap(n), P: p }), a = w('A', 200, 'Off'), z = w('B', 100, 'B');
    const g = m.addObject({ FT: m.newName('Btn'), Ff: 1 << 15, T: m.newString('g'), V: m.newName('B'), Kids: [a, z] }); a.put('Parent', g); z.put('Parent', g); p.put('Annots', [a, z]); m.getTrailer().get('Root', 'AcroForm').put('Fields', [g]);
    const d = abre(bytes(m)); d.marcarTapado([{ pagina: 0, rects: [[78, 84, 96, 102]] }]); d.aplicarTapados(); expect(d.campos(0).map(c => c.valor)).toEqual(['B']);
  });
  it('fijar conserva los adjuntos y no muestra lo oculto', () => {
    const b = conCapa('', true, (m, g) => { const p = m.findPage(0), f = m.addObject({ Type: m.newName('Annot'), Subtype: m.newName('FileAttachment'), Rect: [10, 10, 30, 30] }), s = m.addObject({ Type: m.newName('Annot'), Subtype: m.newName('Square'), Rect: [100, 100, 200, 200], F: 4, OC: g, AP: { N: m.addStream('1 0 0 rg 0 0 100 100 re f', { Type: m.newName('XObject'), Subtype: m.newName('Form'), BBox: [0, 0, 100, 100] }) } }); p.put('Annots', [f, s]); });
    const r = abre(b).guardar(true); expect(pixel(r, 150, 250)).toEqual([255, 255, 255]); expect(abrir(r).findPage(0).get('Annots').length).toBe(2);
  });
  it('editar respeta las capas', async () => {
    const a = abre(conCapa(lineas('visible') + ' /OC /C BDC BT /F 12 Tf 50 300 Td (secreto) Tj ET EMC', true)); await expect(edita(a, 'visible', 'visiblo')).rejects.toThrow('capa oculta');
    const d = abre(conCapa('/OC /C BDC ' + lineas('visible') + ' EMC', false)); await edita(d, 'visible', 'visiblo'); const b = d.guardar(false); expect(textoDe(b)).toContain('visiblo'); expect(textoDe(apagar(b, true))).not.toContain('visiblo');
  });
  it('editar conserva el modo de mezcla', async () => {
    const d = abre(hacerPDF('1 0 0 rg 0 0 400 400 re f /G gs 0 1 1 rg BT /F 90 Tf 20 200 Td (IIIII) Tj ET', 0, m => { m.findPage(0).get('Resources').put('ExtGState', { G: { BM: m.newName('Multiply') } }); })), rojos = () => { const p = abrir(d.guardar(false)).loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false), x = p.getPixels(); let n = 0; for (let i = 0; i < x.length; i += 3) if (x[i + 1] > 60) n++; return n; };
    expect(rojos()).toBe(0); await edita(d, 'IIIII', 'IIIIH'); expect(rojos()).toBe(0);
  });
  it('avisa si no puede escribir un símbolo', () => { const d = abre(hacerPDF('')); expect(() => d.agregarTexto(0, [50, 50, 90, 70], 'A 😀', 12, [0, 0, 0])).toThrow('😀'); d.agregarTexto(0, [50, 50, 90, 70], 'Ñandú € “sí” – 100 %', 12, [0, 0, 0]); expect(textoDe(d.guardar(true))).toContain('Ñandú € “sí” – 100 %'); });
});
