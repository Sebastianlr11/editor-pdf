import type { Documento } from '../motor/documento';
import type { InfoDoc } from '../motor/tipos';
export class FaltaClave extends Error { constructor(m: string, public incorrecta: boolean) { super(m); } }
type Metodos = { [K in keyof Documento as Documento[K] extends (...a: never[]) => unknown ? K : never]: Documento[K] };
const w = new Worker(new URL('../motor/trabajador.ts', import.meta.url), { type: 'module' });
const espera = new Map<number, { ok: (v: never) => void; mal: (e: Error) => void }>();
let n = 0;
w.onmessage = e => {
  const { id, r, error, clave } = e.data, p = espera.get(id); espera.delete(id);
  if (!p) return;
  if (error !== undefined) p.mal(clave ? new FaltaClave(error, clave.incorrecta) : new Error(error)); else p.ok(r as never);
};
w.onerror = e => { for (const p of espera.values()) p.mal(new Error('El motor de PDF falló: ' + e.message)); espera.clear(); };
const pedir = <T>(m: string, args: unknown[]) => new Promise<T>((ok, mal) => { espera.set(++n, { ok, mal }); w.postMessage({ id: n, m, args }); });
export const abrirDoc = (datos: Uint8Array, esImagen: boolean, clave?: string) => pedir<InfoDoc>('abrir', [datos, esImagen, clave]);
export const motor = new Proxy({}, { get: (_, m: string) => (...a: unknown[]) => pedir(m, a) }) as { [K in keyof Metodos]: (...a: Parameters<Metodos[K]>) => Promise<Awaited<ReturnType<Metodos[K]>>> };
