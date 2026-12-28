// Busca letras completas (.ttf/.otf) instaladas en este Mac.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const CARPETAS = [
  '/System/Library/Fonts/Supplemental', '/Library/Fonts', path.join(os.homedir(), 'Library/Fonts'),
  ...['Word', 'Excel', 'PowerPoint'].map(a => `/Applications/Microsoft ${a}.app/Contents/Resources/DFonts`),
];
const ESTILOS = {
  '00': ['', 'regular'], '10': ['bold', 'b', 'bd'], '01': ['italic', 'i', 'it'], '11': ['bolditalic', 'z', 'bi'],
};
export function crearBuscador() {
  const indice = new Map();
  for (const c of CARPETAS) {
    let archivos = [];
    try { archivos = fs.readdirSync(c); } catch { continue; }
    for (const a of archivos) {
      if (!/\.(ttf|otf)$/i.test(a)) continue;
      const k = a.replace(/\.\w+$/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!indice.has(k)) indice.set(k, path.join(c, a));
    }
  }
  return (familia, negrita, cursiva) => {
    const f = String(familia).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!f) return null;
    for (const s of ESTILOS[`${negrita ? 1 : 0}${cursiva ? 1 : 0}`]) { const r = indice.get(f + s); if (r) return r; }
    return null;
  };
}
