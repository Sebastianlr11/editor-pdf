import { describe, expect, it } from 'vitest';
import * as mupdf from 'mupdf';
import { ClaveNecesaria, Documento } from '../src/motor/documento';
import { abrir, ejemplo, escaneado, formulario, foto, letras, textoDe } from './ayudas';
const doc = () => Documento.abrir(ejemplo('completo.pdf'), undefined, letras);
const crudo = (b: Uint8Array) => { const d = abrir(b); return Buffer.from(d.saveToBuffer('decompress=yes').asUint8Array()).toString('latin1'); };
function firma() { const p = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 200, 80], true); p.clear(); const px = p.getPixels(); for (let x = 10; x < 190; x++) for (let y = 38; y < 44; y++) { const i = (y * 200 + x) * 4; px[i + 2] = 160; px[i + 3] = 255; } return p.asPNG().slice(); }

describe('páginas', () => {
  it('ordenar, girar, blanca, duplicar, extraer', () => {
    const d = doc(); d.ordenar([1, 0]); expect(textoDe(d.guardar(false))).toContain('Segunda');
    d.paginaBlanca(1); d.duplicar(0); expect(d.info().paginas.length).toBe(4); expect(textoDe(d.guardar(false), 1)).toContain('Segunda');
    d.girar([0], 90); expect(d.info().paginas[0].ancho).toBeGreaterThan(d.info().paginas[0].alto);
    const e = d.extraer([3]); expect(abrir(e).countPages()).toBe(1); expect(textoDe(e)).toContain('Contrato');
    d.ordenar([0]); expect(() => d.ordenar([])).toThrow();
  });
  it('unir conserva formularios, notas y enlaces', () => {
    const a = Documento.abrir(formulario()); a.llenarCampo(0, 0, 'Ana'); a.agregarNota(0, [10, 10], 'ojo');
    const d = Documento.abrir(formulario());
    expect(d.unir([{ datos: a.guardar(false), esImagen: false }, { datos: ejemplo('completo.pdf'), esImagen: false }, { datos: firma(), esImagen: true }], 1)).toBe(4);
    const r = Documento.abrir(d.guardar(false)); expect(r.info().paginas.length).toBe(5);
    expect(r.campos(1)[0].valor).toBe('Ana'); expect(r.campos(0)[0].valor).toBe('');
    r.llenarCampo(0, 0, 'Luis'); expect(r.campos(1)[0].valor).toBe('Ana'); expect(r.objetos(1)[0].texto).toBe('ojo');
    expect(abrir(r.guardar(false)).loadPage(3).getLinks()[0].getURI()).toContain('ejemplo.com');
  });
  it('separar no arrastra lo de otras páginas', () => { expect(crudo(doc().extraer([0]))).not.toContain('ejemplo.com'); });
});
describe('agregar y firmar', () => {
  it('firma: poner, mover, cambiar tamaño y dejar fija', () => {
    const d = doc(); d.agregarImagen(0, [100, 600, 300, 680], firma());
    let o = d.objetos(0)[0]; expect(o.tipo).toBe('imagen'); expect(o.rect[2] - o.rect[0]).toBeCloseTo(200, 0);
    d.moverObjeto(0, 0, [300, 500, 400, 540]); o = d.objetos(0)[0]; expect(o.rect.map(Math.round)).toEqual([300, 500, 400, 540]);
    d.agregarNota(0, [20, 20], 'revisar');
    const b = d.guardar(true); foto('firma', b); const r = Documento.abrir(b);
    expect(r.objetos(0).map(x => x.tipo)).toEqual(['nota']);
    const p = abrir(b).loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false); const i = 520 * p.getStride() + 350 * 3; expect(p.getPixels()[i + 2]).toBeGreaterThan(p.getPixels()[i] + 60);
    const j = 505 * p.getStride() + 350 * 3; expect([...p.getPixels().slice(j, j + 3)]).toEqual([255, 255, 255]);
    expect(abrir(b).loadPage(1).getLinks().length).toBe(1);
  });
  it('texto, dibujo y resaltado', () => {
    const d = doc(); d.agregarTexto(0, [80, 500, 300, 530], 'Añadí esto: ñ á ¿?', 14, [0.8, 0, 0]);
    d.agregarDibujo(0, [[[100, 550], [150, 570], [200, 550]]], [0, 0.4, 0.9], 3); d.moverObjeto(0, 1, [200, 600, 300, 620]);
    const l = d.textos(0).flatMap(b => b.lineas).find(l => l.texto.includes('Pérez'))!;
    expect(d.marcarTexto(0, [l.rect[0] + 1, l.rect[1] + 5], [l.rect[2] - 1, l.rect[3] - 5], 'Highlight', [1, 0.9, 0.2])).toBe(true);
    d.editarTexto(0, 0, [80, 500, 300, 530], 'Cambiado', 16, [0, 0, 0]);
    const b = d.guardar(true); foto('marcas', b); expect(textoDe(b)).toContain('Cambiado');
  });
});
describe('tapar datos', () => {
  it('el dato desaparece del archivo, no solo de la vista', () => {
    const d = doc(), h = d.buscarTexto('79.456.123'); expect(h.length).toBe(1);
    d.agregarNota(1, [h[0].rects[0][0], h[0].rects[0][1]], 'cédula 79.456.123');
    d.marcarTapado(h); expect(d.info().tapadosPendientes).toBe(1); expect(d.aplicarTapados()).toEqual({ zonas: 1, quedan: 0 });
    const b = d.guardar(false); foto('tapado', b, 1);
    expect(textoDe(b, 1)).not.toContain('456'); expect(textoDe(b, 1)).toContain('dato secreto'); expect(d.objetos(1).length).toBe(0); expect(crudo(b)).not.toContain('79.456');
  });
  it('también borra lo escrito en un campo', () => {
    const d = Documento.abrir(formulario()); d.llenarCampo(0, 0, 'SECRETO'); d.marcarTapado([{ pagina: 0, rects: [[70, 20, 310, 60]] }]); d.aplicarTapados();
    expect(crudo(d.guardar(false))).not.toContain('SECRETO');
  });
});
describe('formularios, claves y escaneados', () => {
  it('llena texto, casilla y lista', () => {
    const d = Documento.abrir(formulario()); expect(d.campos(0).map(c => c.clase)).toEqual(['texto', 'casilla', 'lista']);
    d.llenarCampo(0, 0, 'José Núñez'); d.llenarCampo(0, 1, null); d.llenarCampo(0, 2, 'Pasto');
    const b = d.guardar(true); foto('formulario', b); const c = Documento.abrir(b).campos(0);
    expect([c[0].valor, c[1].marcado, c[2].valor]).toEqual(['José Núñez', true, 'Pasto']);
  });
  it('pide la clave', () => {
    const b = abrir(ejemplo('completo.pdf')).saveToBuffer('encrypt=aes-256,user-password=abc,owner-password=xyz').asUint8Array().slice();
    expect(() => Documento.abrir(b)).toThrow(ClaveNecesaria); expect(() => Documento.abrir(b, 'no')).toThrow('correcta');
    const d = Documento.abrir(b, 'abc'); d.girar([0], 90); expect(textoDe(d.guardar(false))).toContain('Contrato');
  });
  it('archivo dañado', () => { expect(() => Documento.abrir(new TextEncoder().encode('hola'))).toThrow(); });
  it('escaneado: agrega texto invisible y luego se puede editar', async () => {
    const d = Documento.abrir(escaneado(), undefined, letras); expect(d.necesitaLectura()).toEqual([0]); expect(doc().necesitaLectura()).toEqual([]);
    const o = doc().textos(1).flatMap(b => b.lineas).find(l => l.texto.includes('secreto'))!, w = (o.rect[2] - o.rect[0]) / 2;
    d.ponerLectura(0, [{ rect: o.rect, base: o.rect[3] - 3, palabras: [{ texto: 'Texto', rect: [o.rect[0], o.rect[1], o.rect[0] + w - 5, o.rect[3]] }, { texto: 'leído', rect: [o.rect[0] + w, o.rect[1], o.rect[2], o.rect[3]] }] }]);
    expect(textoDe(d.guardar(false))).toContain('Texto leído'); expect(d.necesitaLectura()).toEqual([]);
    const l = d.textos(0)[0].lineas[0]; expect(l.escaneada).toBe(true);
    await d.cambiarTexto({ pagina: 0, modo: 'linea', id: l.id, original: l.texto, nuevo: 'Texto corregido' }); const b = d.guardar(false); foto('escaneado', b); expect(textoDe(b)).toContain('corregido');
  });
});
