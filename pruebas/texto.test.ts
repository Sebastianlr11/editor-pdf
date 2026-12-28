import { describe, expect, it } from 'vitest';
import * as mupdf from 'mupdf';
import { Documento } from '../src/motor/documento';
import { abrir, ejemplo, foto, letras, textoDe } from './ayudas';
const doc = (n = 'completo.pdf') => Documento.abrir(ejemplo(n), undefined, letras);
const linea = (d: Documento, t: string, p = 0) => { const l = d.textos(p).flatMap(b => b.lineas).find(l => l.texto.includes(t)); if (!l) throw new Error('sin línea ' + t); return l; };
const cambia = (d: Documento, de: string, a: string, p = 0) => { const l = linea(d, de, p); return d.cambiarTexto({ pagina: p, modo: 'linea', id: l.id, original: l.texto, nuevo: l.texto.replace(de, a) }); };
/** Cuántos puntos cambian de verdad fuera de un rectángulo. */
function difFuera(a: Uint8Array, b: Uint8Array, r: number[]) {
  const pix = (x: Uint8Array) => { const p = abrir(x).loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceGray, false); return { w: p.getWidth(), h: p.getHeight(), s: p.getStride(), d: p.getPixels().slice() }; };
  const A = pix(a), B = pix(b); let n = 0;
  for (let y = 0; y < A.h; y++) for (let x = 0; x < A.w; x++) if (!(x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]) && Math.abs(A.d[y * A.s + x] - B.d[y * B.s + x]) > 40) n++;
  return n;
}
describe('cambiar el texto original', () => {
  it('conserva la letra original y no toca nada más', async () => {
    const d = doc(), antes = d.guardar(false), l = linea(d, '1.200.000 cada');
    const r = await cambia(d, '1.200.000 cada', '1.202.100 cada');
    expect(r.letraCambiada).toBeNull();
    const b = d.guardar(false); foto('linea', b);
    expect(textoDe(b)).toContain('$1.202.100 cada'); expect(textoDe(b)).not.toContain('1.200.000 cada');
    expect(difFuera(antes, b, [l.rect[0] - 2, l.rect[1] - 2, 612, l.rect[3] + 2])).toBe(0);
  });
  it('si falta una letra usa la misma familia completa', async () => {
    const d = doc(); const r = await cambia(d, 'Contrato', 'Zwykx');
    expect(r.letraCambiada?.identica).toBe(true);
    const b = d.guardar(false); foto('identica', b); expect(textoDe(b)).toContain('Zwykx de arriendo');
  });
  it('tabla: respeta el fondo de color', async () => {
    const d = doc(); await cambia(d, 'Concepto', 'Detalle'); const b = d.guardar(false); foto('tabla', b); expect(textoDe(b)).toContain('Detalle');
  });
  it('texto inclinado', async () => { const d = doc(); await cambia(d, 'Copia sin', 'Copia con'); const b = d.guardar(false); foto('inclinado', b); expect(textoDe(b)).toContain('Copia con valor'); });
  it('se puede editar dos veces y borrar', async () => {
    const d = doc(); await cambia(d, 'Fecha límite', 'Fecha final'); await cambia(d, 'enero', 'mayo');
    expect(textoDe(d.guardar(false))).toContain('Fecha final: 15 de mayo de 2027');
    await cambia(d, 'Fecha final: 15 de mayo de 2027', ''); expect(textoDe(d.guardar(false))).not.toContain('de mayo de');
  });
  it('editar varias veces con la misma letra no daña el texto para copiar', async () => {
    const d = doc(), p = d.textos(0).find(b => b.texto.includes('señor'))!;
    await d.cambiarTexto({ pagina: 0, modo: 'parrafo', id: p.id, original: p.texto, nuevo: p.texto.replace('Andrés', 'Tomás') });
    await cambia(d, 'aparte', 'por aparte'); await cambia(d, 'Bogotá', 'Pasto');
    const t = textoDe(d.guardar(true)).replace(/\s+/g, ' ');
    expect(t).not.toContain('\ufffd'); expect(t).toContain('El señor Tomás Pérez, mayor de edad'); expect(t).toContain('acordado en Pasto'); expect(t).toContain('cobran por aparte');
  });
  it('un título centrado sigue centrado', async () => { const d = doc(); await cambia(d, 'arriendo', 'arriendo de vivienda urbana'); const l = linea(d, 'Contrato'); expect((l.rect[0] + l.rect[2]) / 2).toBeCloseTo(306, 0); });
  it('párrafo: reacomoda las líneas', async () => {
    const d = doc(), p = d.textos(0).find(b => b.texto.includes('señor'))!;
    expect(p.texto).not.toContain('\n');
    const r = await d.cambiarTexto({ pagina: 0, modo: 'parrafo', id: p.id, original: p.texto, nuevo: p.texto.replace('Andrés Pérez', 'Andrés Pérez Pérez de la Espriella y Compañía') });
    const b = d.guardar(false); foto('parrafo', b);
    const q = d.textos(0).filter(x => x.texto.includes('señor'))[0];
    expect(textoDe(b).replace(/\s+/g, ' ')).toContain('Espriella y Compañía, mayor de edad'); expect(q.rect[2]).toBeLessThanOrEqual(p.rect[2] + 2); expect(r.seSale).toBe(false);
  });
  it('párrafo centrado sigue centrado', async () => {
    const d = doc(), p = d.textos(0).find(b => b.texto.includes('validez'))!;
    await d.cambiarTexto({ pagina: 0, modo: 'parrafo', id: p.id, original: p.texto, nuevo: p.texto.replace('tiene validez legal', 'legal') });
    const b = d.guardar(false); foto('centrado', b);
    const l = linea(d, 'documento legal'); expect((l.rect[0] + l.rect[2]) / 2).toBeCloseTo((p.rect[0] + p.rect[2]) / 2, 0);
  });
  it('una dirección conserva sus saltos de línea', async () => {
    const d = doc(), p = d.textos(1).find(b => b.texto.includes('Ana Ruiz'))!;
    expect(p.texto).toBe('Ana Ruiz\nCalle 10 # 5-20, apartamento 301\nBogotá');
    await d.cambiarTexto({ pagina: 1, modo: 'parrafo', id: p.id, original: p.texto, nuevo: p.texto.replace('Ruiz', 'Rosa Ruiz') });
    expect(d.textos(1).some(b => b.texto === 'Ana Rosa Ruiz\nCalle 10 # 5-20, apartamento 301\nBogotá')).toBe(true);
  });
  it('tamaño y color', async () => {
    const d = doc(), l = linea(d, 'Fecha'); await d.cambiarTexto({ pagina: 0, modo: 'linea', id: l.id, original: l.texto, nuevo: l.texto, tam: 20, color: [0, 0, 1] });
    const m = linea(d, 'Fecha'); expect(m.tam).toBeCloseTo(20, 0); expect(m.color[2]).toBeCloseTo(1);
  });
  it('página girada', async () => {
    const d = doc(); d.girar([0], 90); await cambia(d, 'Contrato', 'Contra'); d.girar([0], -90);
    const b = d.guardar(false); foto('girada', b); expect(textoDe(b)).toContain('Contra de arriendo');
  });
  it('PDF creado por el Mac', async () => { const d = doc('mac.pdf'); await cambia(d, 'número 123', 'número 321'); await cambia(d, 'Total', 'Valor'); const b = d.guardar(false); foto('mac', b); expect(textoDe(b)).toContain('número 321'); expect(textoDe(b)).toContain('Valor: 50'); });
  it('deshacer y rehacer', async () => {
    const d = doc(); await cambia(d, 'Fecha', 'Día'); d.deshacer(); expect(textoDe(d.guardar(false))).toContain('Fecha límite'); d.rehacer(); expect(textoDe(d.guardar(false))).toContain('Día límite');
  });
  it('rechaza una edición sobre texto que ya cambió', async () => { await expect(doc().cambiarTexto({ pagina: 0, modo: 'linea', id: 0, original: 'otra cosa', nuevo: 'x' })).rejects.toThrow(); });
});
