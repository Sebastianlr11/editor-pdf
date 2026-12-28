export type Rect = [number, number, number, number];
export type Punto = [number, number];
export type RGB = [number, number, number];

export interface InfoPagina { ancho: number; alto: number }
export interface InfoDoc {
  paginas: InfoPagina[];
  tieneFormulario: boolean;
  tieneFirmaDigital: boolean;
  teniaClave: boolean;
  puedeDeshacer: boolean;
  puedeRehacer: boolean;
  tapadosPendientes: number;
}
export interface LineaTexto {
  id: number; bloque: number; texto: string; rect: Rect;
  fuente: string; tam: number; color: RGB; negrita: boolean; cursiva: boolean;
  horizontal: boolean; escaneada: boolean;
}
export interface BloqueTexto { id: number; rect: Rect; texto: string; lineas: LineaTexto[] }
export interface CambioTexto {
  pagina: number; modo: 'linea' | 'parrafo'; id: number;
  /** Texto que el usuario veía antes de editar; evita editar el lugar equivocado. */
  original: string; nuevo: string; tam?: number; color?: RGB;
}
export interface ResultadoTexto {
  /** null: se conservó la letra original. */
  letraCambiada: { de: string; a: string; identica: boolean } | null;
  seSale: boolean; seMonta: boolean; faltantes: string;
}
export type TipoObjeto = 'texto' | 'imagen' | 'dibujo' | 'resaltado' | 'nota' | 'tapado' | 'otro';
export interface Objeto {
  indice: number; tipo: TipoObjeto; rect: Rect; texto: string; tam: number; color: RGB; movible: boolean;
}
export interface Campo {
  indice: number; clase: 'texto' | 'casilla' | 'opcion' | 'lista'; rect: Rect; nombre: string;
  valor: string; marcado: boolean; opciones: { nombre: string; valor: string }[]; multilinea: boolean; soloLectura: boolean; maximo: number;
}
export type EstiloMarca = 'Highlight' | 'Underline' | 'StrikeOut';
export interface LineaOCR { rect: Rect; /** Altura donde se apoyan las letras. */ base: number; palabras: { texto: string; rect: Rect }[] }
/** Busca una letra completa en el computador. */
export type BuscadorLetras = (familia: string, negrita: boolean, cursiva: boolean) => Promise<Uint8Array | null>;
