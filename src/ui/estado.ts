import type { InfoDoc } from '../motor/tipos';
export type Herramienta = 'mover' | 'editar' | 'texto' | 'firma' | 'imagen' | 'marcar' | 'dibujar' | 'nota' | 'tapar';
export interface Colocar { png: Uint8Array; url: string; proporcion: number; ancho: number }
export const estado = {
  info: null as InfoDoc | null, nombre: '', zoom: 1, herramienta: 'mover' as Herramienta, version: 0, sucio: false,
  modoTexto: 'linea' as 'linea' | 'parrafo', tamTexto: 14, colorTexto: '#161a26',
  estiloMarca: 'Highlight' as 'Highlight' | 'Underline' | 'StrikeOut', colorMarca: '#ffe033',
  colorDibujo: '#1d3fbb', grosor: 2, colocar: null as Colocar | null,
  elegidas: new Set<number>(), objeto: null as { pagina: number; indice: number } | null,
};
