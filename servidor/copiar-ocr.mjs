// Deja el lector de escaneados dentro de la app, para que funcione sin internet.
import fs from 'node:fs';
const nm = new URL('../node_modules/', import.meta.url), dst = new URL('../public/ocr/', import.meta.url);
fs.mkdirSync(dst, { recursive: true });
const copia = (a, b) => fs.copyFileSync(new URL(a, nm), new URL(b, dst));
copia('tesseract.js/dist/worker.min.js', 'worker.min.js');
for (const v of ['', '-simd', '-relaxedsimd']) copia(`tesseract.js-core/tesseract-core${v}-lstm.wasm.js`, `tesseract-core${v}-lstm.wasm.js`);
for (const l of ['spa', 'eng']) copia(`@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, `${l}.traineddata.gz`);
