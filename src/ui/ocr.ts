import type { LineaOCR, Rect } from '../motor/tipos';
import { motor } from './motor';
import { avisar, el } from './util';
import { estado } from './estado';
/** Lee el texto de las páginas escaneadas. Todo ocurre en este computador. */
export async function leerEscaneadas(paginas: number[], alTerminarPagina: () => Promise<void>) {
  const { createWorker } = await import('tesseract.js');
  const barra = el('progress', { max: paginas.length, value: 0 }), texto = el('p', {}, 'Preparando el lector…');
  const ocr = new URL('ocr', document.baseURI).href;
  let cancelado = false;
  const d = el('dialog', { oncancel: (e: Event) => { e.preventDefault(); cancelado = true; } }, el('h2', {}, 'Leyendo el texto de las páginas escaneadas'), texto, barra, el('div', { className: 'pie' }, el('button', { className: 'btn', onclick: () => { cancelado = true; texto.textContent = 'Terminando la página actual…'; } }, 'Detener')));
  document.body.append(d); d.showModal();
  let hechas = 0, palabras = 0, dudosas = 0;
  let w: Awaited<ReturnType<typeof createWorker>> | null = null;
  try {
    w = await createWorker(['spa', 'eng'], 1, {
      workerPath: ocr + '/worker.min.js', corePath: ocr, langPath: ocr, workerBlobURL: false,
      logger: m => { if (m.status === 'recognizing text') barra.value = hechas + m.progress; },
    });
    for (const p of paginas) {
      if (cancelado) break;
      texto.textContent = `Página ${p + 1} (${hechas + 1} de ${paginas.length})`;
      const { ancho, alto } = estado.info!.paginas[p], e = Math.min(300 / 72, 4200 / Math.max(ancho, alto));
      const png = await motor.dibujarPNG(p, e);
      const { data } = await w.recognize(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }), {}, { blocks: true, text: false });
      const r = (b: { x0: number; y0: number; x1: number; y1: number }): Rect => [b.x0 / e, b.y0 / e, b.x1 / e, b.y1 / e];
      const lineas: LineaOCR[] = [];
      for (const b of data.blocks ?? []) for (const q of b.paragraphs) for (const l of q.lines) {
        const ps = l.words.filter(x => x.text.trim() && x.confidence > 25);
        if (!ps.length) continue;
        palabras += ps.length; dudosas += ps.filter(x => x.confidence < 70).length;
        lineas.push({ rect: r(l.bbox), base: (l.baseline.y0 + l.baseline.y1) / 2 / e, palabras: ps.map(x => ({ texto: x.text, rect: r(x.bbox) })) });
      }
      if (lineas.length) await motor.ponerLectura(p, lineas);
      hechas++; barra.value = hechas; await alTerminarPagina();
    }
  } finally { await w?.terminate(); d.close(); d.remove(); }
  avisar(palabras ? `Leí ${palabras} palabras en ${hechas} ${hechas === 1 ? 'página' : 'páginas'}. ${dudosas ? `${dudosas} quedaron con dudas: revísalas antes de confiar en ellas.` : 'Aun así, revisa los datos importantes.'}` : 'No encontré texto legible.', { dura: 10000 });
}
