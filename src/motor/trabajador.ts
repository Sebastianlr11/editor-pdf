import type { Documento } from './documento';
import type { BuscadorLetras } from './tipos';

// En la versión web no hay letras del Mac: se usan las que trae el motor.
const letras: BuscadorLetras = async (f, n, c) => {
  if (import.meta.env.MODE === 'web') return null;
  const r = await fetch(`/letras?f=${encodeURIComponent(f)}&n=${n ? 1 : 0}&c=${c ? 1 : 0}`);
  return r.status === 200 ? new Uint8Array(await r.arrayBuffer()) : null;
};
// El motor tarda en cargar. Se importa así para poder recibir pedidos desde ya: con un import normal, los que llegan antes se pierden.
const modulo = import('./documento');
modulo.catch(() => {}); // el error se informa al atender cada pedido
let doc: Documento | null = null;
let cola: Promise<unknown> = Promise.resolve();

async function atender(m: string, args: unknown[]): Promise<unknown> {
  const { Documento } = await modulo.catch(() => { throw new Error('No se pudo cargar el editor. Revisa tu conexión y recarga la página.'); });
  if (m === 'abrir') {
    const [datos, esImagen, clave] = args as [Uint8Array, boolean, string | undefined];
    // Solo reemplaza al abierto si el nuevo se puede leer completo.
    const nuevo = esImagen ? Documento.deImagen(datos, letras) : Documento.abrir(datos, clave, letras), info = nuevo.info();
    doc = nuevo; return info;
  }
  if (!doc) throw new Error('No hay ningún PDF abierto.');
  return (doc as unknown as Record<string, (...a: unknown[]) => unknown>)[m](...args);
}
self.onmessage = (e: MessageEvent<{ id: number; m: string; args: unknown[] }>) => {
  const { id, m, args } = e.data;
  // Un pedido a la vez: dos cambios nunca se pisan.
  cola = cola.then(async () => {
    try { self.postMessage({ id, r: await atender(m, args) }); }
    catch (x) { self.postMessage({ id, error: x instanceof Error ? x.message : String(x), clave: x instanceof Error && x.name === 'ClaveNecesaria' ? { incorrecta: (x as Error & { incorrecta: boolean }).incorrecta } : undefined }); }
  });
};
