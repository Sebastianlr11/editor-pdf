export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
type Hijo = Node | string | null | undefined | false;
/** Crea un elemento. El texto siempre entra como texto, nunca como HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...hijos: Hijo[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    if (k === 'style') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k in e && k !== 'list') (e as unknown as Record<string, unknown>)[k] = v;
    else e.setAttribute(k, String(v));
  }
  for (const h of hijos) if (h) e.append(h);
  return e;
}
export function avisar(texto: string, op: { error?: boolean; boton?: string; alPulsar?: () => void; dura?: number; fijo?: boolean } = {}) {
  const quitar = () => caja.remove();
  const caja = el('div', { className: op.error ? 'error' : op.fijo ? 'fijo' : '' }, el('span', {}, texto),
    op.boton ? el('button', { onclick: () => { quitar(); op.alPulsar?.(); } }, op.boton) : null);
  // Solo quedan a la vista los últimos avisos, para no tapar el documento.
  const a = $('avisos'); for (const v of [...a.children]) if (!v.className && !v.querySelector('button')) v.remove();
  for (const v of [...a.children].filter(x => x.className !== 'fijo').slice(0, -2)) v.remove();
  a.append(caja);
  if (!op.fijo) setTimeout(quitar, op.dura ?? (op.error || op.boton ? 9000 : 4500));
  return quitar;
}
export const fallo = (e: unknown) => { console.error(e); avisar(e instanceof Error ? e.message : String(e), { error: true }); };

/** Ventana de diálogo. Devuelve el valor del botón pulsado, o null si se cancela. */
export function dialogo<T>(titulo: string, contenido: Hijo[], botones: { texto: string; clase?: string; valor: () => T | undefined }[], alAbrir?: (cerrar: (v: T | null) => void) => void): Promise<T | null> {
  return new Promise(res => {
    const cerrar = (v: T | null) => { res(v); d.close(); d.remove(); };
    const d = el('dialog', { oncancel: (e: Event) => { e.preventDefault(); cerrar(null); } }) as HTMLDialogElement;
    const f = el('form', { onsubmit: (e: Event) => { e.preventDefault(); const v = botones.at(-1)?.valor(); if (v !== undefined) cerrar(v); } }, el('h2', {}, titulo), ...contenido,
      el('div', { className: 'pie' }, el('button', { type: 'button', className: 'btn', onclick: () => cerrar(null) }, 'Cancelar'),
        ...botones.map((b, i) => el('button', { type: i === botones.length - 1 ? 'submit' : 'button', className: `btn ${b.clase ?? ''}`, onclick: i === botones.length - 1 ? undefined : () => { const v = b.valor(); if (v !== undefined) cerrar(v); } }, b.texto))));
    d.append(f); document.body.append(d); d.showModal(); alAbrir?.(cerrar);
  });
}
export const pedirTexto = (titulo: string, ayuda: string, valor = '', tipo: 'text' | 'password' | 'area' = 'text') => {
  const i = tipo === 'area' ? el('textarea', { rows: 4, value: valor }) : el('input', { type: tipo, value: valor });
  i.setAttribute('aria-label', titulo);
  return dialogo<string>(titulo, [el('p', {}, ayuda), i], [{ texto: 'Aceptar', clase: 'fuerte', valor: () => i.value }], () => i.focus());
};
export const hexARGB = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
export const rgbAHex = (c: number[]) => '#' + c.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
export function bajar(datos: Uint8Array, nombre: string, tipo = 'application/pdf') {
  const u = URL.createObjectURL(new Blob([datos as Uint8Array<ArrayBuffer>], { type: tipo }));
  el('a', { href: u, download: nombre }).click(); setTimeout(() => URL.revokeObjectURL(u), 60000);
}
/** "1-3, 5" -> [0,1,2,4] */
export function leerRango(t: string, total: number): number[] {
  const r: number[] = [];
  for (const p of t.split(',').map(x => x.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(p); if (!m) throw new Error(`No entiendo «${p}». Escribe por ejemplo: 1-3, 5`);
    const a = +m[1], b = +(m[2] ?? m[1]);
    if (a < 1 || b > total || a > b) throw new Error(`«${p}» no existe: el PDF tiene ${total} páginas.`);
    for (let i = a; i <= b; i++) r.push(i - 1);
  }
  if (!r.length) throw new Error('Escribe qué páginas quieres.');
  return r;
}
