// Usa la app en un Chrome real, de principio a fin. Uso: npm run build && npm run test:pantalla
// SITIO=https://… prueba una versión ya publicada en vez de la local.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as mupdf from 'mupdf';
const dir = process.env.FOTOS || fs.mkdtempSync(path.join(os.tmpdir(), 'editor-pdf-')); fs.mkdirSync(dir, { recursive: true });
const ej = n => path.join(import.meta.dirname, 'ejemplos', n), abrir = b => mupdf.Document.openDocument(b, 'application/pdf').asPDF();
const texto = (f, p = 0) => abrir(fs.readFileSync(f)).loadPage(p).toStructuredText('').asText();
// PDF escaneado de mentira: una foto de la página, sin texto
const pix = abrir(fs.readFileSync(ej('completo.pdf'))).loadPage(0).toPixmap(mupdf.Matrix.scale(2.5, 2.5), mupdf.ColorSpace.DeviceRGB, false, false), sc = new mupdf.PDFDocument();
sc.insertPage(-1, sc.addPage([0, 0, 612, 792], 0, { XObject: { I: sc.addImage(new mupdf.Image(pix)) } }, 'q 612 0 0 792 0 0 cm /I Do Q')); fs.writeFileSync(path.join(dir, 'escaneado.pdf'), sc.saveToBuffer('').asUint8Array());

const PARTE = process.argv[2] ?? '1', PUERTO = 4598 + Number(PARTE), SITIO = process.env.SITIO || `http://127.0.0.1:${PUERTO}/`, srv = process.env.SITIO ? null : spawn('node', [path.join(import.meta.dirname, '../servidor/servir.mjs')], { env: { ...process.env, PUERTO, SIN_ABRIR: '1' } });
if (srv) await new Promise(r => srv.stdout.once('data', r));
const nav = await chromium.launch({ channel: 'chrome' }); let mal = 0;
const pg = await nav.newPage({ viewport: { width: 1280, height: 860 }, acceptDownloads: true }); pg.setDefaultTimeout(15000);
const errores = [], externos = []; pg.on('pageerror', e => errores.push(e.message)); pg.on('console', m => m.type() === 'error' && errores.push(m.text())); pg.on('request', r => { if (/^http/.test(r.url()) && !r.url().startsWith(SITIO)) externos.push(r.url()); });
const paso = async (n, f) => { const t = Date.now(); try { await f(); console.log('✓', n, `${Date.now() - t} ms`); } catch (e) { mal++; console.log('✗', n, '\n   ', e.message.split('\n').slice(0, 4).join('\n    ')); await pg.screenshot({ path: path.join(dir, `fallo-${PARTE}-${mal}.png`) }); await pg.keyboard.press('Escape'); } };
const ok = (c, m) => { if (!c) throw new Error(m); };
const archivos = async (boton, fs) => { const [c] = await Promise.all([pg.waitForEvent('filechooser'), boton.click()]); await c.setFiles(fs); await pg.waitForTimeout(250); const s = B('Abrir de todos modos'); if (await s.isVisible()) await s.click(); };
const B = t => pg.getByRole('button', { name: t, exact: true }), hoja = i => pg.locator('.pagina').nth(i), foto = n => pg.screenshot({ path: path.join(dir, n + '.png') });
const li0 = async () => { await pg.locator('#miniaturas li').nth(0).click(); await quieto(); };
const quieto = () => pg.waitForTimeout(450);
const descargar = async n => { await B('Descargar PDF').click(); const [d] = await Promise.all([pg.waitForEvent('download'), B('Descargar').click()]); const f = path.join(dir, n); await d.saveAs(f); return f; };
try {
  await pg.goto(SITIO); await foto('01-inicio');
  await paso('abrir', async () => { await archivos(B('Elegir archivo'), ej('completo.pdf')); await pg.waitForSelector('#miniaturas li:nth-child(2)'); await quieto(); await foto('02-abierto'); });
  if (PARTE === '1') {
  await paso('editar una línea', async () => {
    await B('Editar texto').click(); await quieto(); const z = hoja(0).locator('.zona'); ok(await z.count() > 8, 'faltan zonas de texto');
    await z.first().click(); await quieto(); await foto('03-editando'); await pg.keyboard.type(' nuevo'); await pg.keyboard.press('Enter'); await quieto(); await foto('04-editado');
  });
  await paso('editar un párrafo', async () => {
    await B('Párrafo completo').click(); await quieto(); const zs = hoja(0).locator('.zona'); let k = 0; for (; k < await zs.count(); k++) if ((await zs.nth(k).boundingBox()).height > 60) break; await zs.nth(k).click(); await quieto(); const t = pg.locator('.escribiendo'); await t.fill((await t.inputValue()).replace('Andrés Pérez', 'Juan Carlos Rodríguez Zapata')); ok((await t.inputValue()).includes('Zapata'), 'párrafo equivocado'); await foto('05-parrafo'); await B('Guardar cambio').click(); await quieto(); await foto('06-parrafo-listo');
  });
  await paso('cambiar de herramienta guarda lo que se escribía', async () => { await B('Línea por línea').click(); await quieto(); const z = hoja(0).locator('.zona'), n = await z.count(); let k = 0; for (; k < n; k++) { const b = await z.nth(k).boundingBox(); if (b.height > 40) break; } await z.nth(k).click(); await quieto(); await pg.locator('.escribiendo').fill('Copia válida'); await B('Mover y llenar').click(); await quieto(); });
  await paso('agregar texto', async () => { await B('Agregar texto').click(); await quieto(); await hoja(0).locator('.capa').click({ position: { x: 420, y: 520 } }); await pg.keyboard.type('Añadido a mano'); await pg.keyboard.press('Tab'); await quieto(); });
  await paso('firmar', async () => {
    await B('Firmar').click(); const b = await pg.locator('.lienzo').boundingBox(); await pg.mouse.move(b.x + 60, b.y + 120); await pg.mouse.down(); for (let k = 0; k < 40; k++) await pg.mouse.move(b.x + 60 + k * 9, b.y + 90 + Math.sin(k / 3) * 45); await pg.mouse.up(); await foto('07-firma');
    await B('Usar esta firma').click(); await quieto(); await hoja(0).locator('.capa').click({ position: { x: 420, y: 620 } }); await pg.waitForSelector('.objeto.elegido'); await quieto(); await foto('08-firmado');
    const o = await pg.locator('.objeto.elegido').boundingBox(); await pg.mouse.move(o.x + 30, o.y + 10); await pg.mouse.down(); await pg.mouse.move(o.x - 70, o.y + 40, { steps: 5 }); await pg.mouse.up(); await quieto(); await quieto();
    const p = await pg.locator('.objeto.elegido').boundingBox(); ok(Math.abs(p.x - o.x + 100) < 4, `la firma no se movió bien (${p.x - o.x})`);
    const t = await pg.locator('.tirador').boundingBox(); await pg.mouse.move(t.x + 7, t.y + 7); await pg.mouse.down(); await pg.mouse.move(t.x + 57, t.y + 20, { steps: 4 }); await pg.mouse.up(); await quieto(); await quieto(); ok((await pg.locator('.objeto.elegido').boundingBox()).width > p.width + 35, 'no cambió de tamaño');
  });
  await paso('resaltar y dibujar', async () => {
    await B('Resaltar').first().click(); await quieto(); const b = await hoja(0).locator('.capa').boundingBox(); await pg.mouse.move(b.x + 100, b.y + 145); await pg.mouse.down(); await pg.mouse.move(b.x + 500, b.y + 145, { steps: 6 }); await pg.mouse.up(); await quieto();
    await B('Dibujar').click(); await quieto(); await pg.mouse.move(b.x + 100, b.y + 640); await pg.mouse.down(); await pg.mouse.move(b.x + 200, b.y + 680, { steps: 9 }); await pg.mouse.up(); await quieto();
  });
  await paso('nota', async () => { await B('Nota').click(); await quieto(); await hoja(0).locator('.capa').click({ position: { x: 40, y: 40 } }); await pg.locator('dialog textarea').fill('Revisar con abogado'); await B('Aceptar').click(); await quieto(); await foto('09-marcas'); });
  await paso('tapar datos', async () => {
    await B('Tapar datos').click(); await pg.getByLabel('Texto que quieres tapar').fill('79.456.123'); await B('Marcar todos').click(); await quieto(); await pg.locator('#miniaturas li').nth(1).click(); await quieto(); await quieto(); await foto('10-tapar');
    await B('Descargar PDF').click(); await pg.getByText('siguen en el PDF').waitFor(); await pg.locator('dialog').getByRole('button', { name: 'Cancelar' }).click();
    await B('Borrar definitivamente (1)').click(); await pg.locator('dialog').getByRole('button', { name: 'Borrar definitivamente' }).click(); await quieto(); await foto('11-tapado');
  });
  await paso('descargar y revisar el archivo', async () => {
    const f = await descargar('resultado.pdf'), t = texto(f).replace(/\s+/g, ' '); for (const x of ['Contrato de arriendo nuevo', 'Juan Carlos Rodríguez Zapata', 'Copia válida', 'Añadido a mano']) ok(t.includes(x), 'falta: ' + x);
    ok(!texto(f, 1).includes('456'), 'el dato tapado sigue ahí'); ok(texto(f, 1).includes('secreto'), 'borró de más');
    fs.writeFileSync(path.join(dir, '12-resultado.png'), abrir(fs.readFileSync(f)).loadPage(0).toPixmap(mupdf.Matrix.scale(1.6, 1.6), mupdf.ColorSpace.DeviceRGB, false, true).asPNG());
  });
  } else if (PARTE === '2') {
  await paso('páginas: unir, reordenar, girar, quitar y deshacer', async () => {
    const li = pg.locator('#miniaturas li'); await archivos(B('Unir otro archivo'), [ej('mac.pdf'), path.join(dir, '01-inicio.png')]); await pg.waitForFunction(() => document.querySelectorAll('#miniaturas li').length === 4); await quieto();
    await pg.setViewportSize({ width: 1280, height: 1400 }); await quieto(); await li.nth(3).dragTo(li.nth(0), { targetPosition: { x: 60, y: 6 } }); await quieto(); await quieto(); await foto('13-reordenado');
    const f = await descargar('orden.pdf'); ok(texto(f, 1).includes('Contrato') && texto(f, 3).includes('Factura') && !texto(f, 0).trim(), 'no quedó en orden'); await pg.setViewportSize({ width: 1280, height: 860 });
    await li.nth(0).click(); await B('Girar').click(); await quieto(); await B('Quitar páginas').click(); await pg.waitForFunction(() => document.querySelectorAll('#miniaturas li').length === 3); await pg.locator('#avisos').getByRole('button', { name: 'Deshacer' }).click(); await pg.waitForFunction(() => document.querySelectorAll('#miniaturas li').length === 4);
  });
  await paso('separar', async () => { await B('Separar').click(); await pg.getByText('Cada página en su propio PDF').click(); await foto('14-separar'); const [d] = await Promise.all([pg.waitForEvent('download'), pg.locator('dialog').getByRole('button', { name: 'Separar' }).click()]); ok(/\.zip$/.test(d.suggestedFilename()), d.suggestedFilename()); });
  await paso('escaneado: leer y editar', async () => {
    await archivos(B('Abrir'), path.join(dir, 'escaneado.pdf')); await B('Leer el texto').click({ timeout: 8000 }); await pg.waitForSelector('dialog', { state: 'detached', timeout: 60000 }); await quieto(); await foto('15-leido');
    const f = await descargar('leido.pdf'), t = texto(f).replace(/\s+/g, ' '); console.log('   leyó:', t.slice(0, 230)); for (const x of ['Contrato de arriendo', 'según lo acordado', 'administración']) ok(t.includes(x), 'no leyó: ' + x);
    await hoja(0).locator('.zona').first().click(); await quieto(); await pg.locator('.escribiendo').fill('Contrato de venta'); await pg.keyboard.press('Enter'); await quieto(); await quieto(); await foto('16-escaneado-editado');
  });
  await paso('escaneado editado: quedó en el archivo', async () => { const f = await descargar('escaneado-editado.pdf'); ok(texto(f).includes('Contrato de venta') && !texto(f).includes('Contrato de arriendo'), texto(f).slice(0, 80)); });
  await paso('archivo dañado: avisa y conserva el abierto', async () => { fs.writeFileSync(path.join(dir, 'malo.pdf'), 'hola'); await archivos(B('Abrir'), path.join(dir, 'malo.pdf')); await pg.getByText('No pude abrir el archivo').waitFor(); ok(await pg.locator('.pagina').count() === 1 && (await pg.locator('#nombre').textContent()) === 'escaneado.pdf', 'se perdió el PDF abierto'); const q = errores.filter(e => !/No pude abrir|format|repair|objects|trailer|xref|version/i.test(e)); errores.splice(0, errores.length, ...q); });
  await paso('duplicar conserva la elección', async () => { await archivos(B('Abrir'), ej('completo.pdf')); await pg.waitForSelector('#miniaturas li:nth-child(2)'); const li = pg.locator('#miniaturas li'); await li.nth(0).click(); await li.nth(1).click({ modifiers: ['Shift'] }); await B('Duplicar').click(); await pg.waitForSelector('#miniaturas li:nth-child(4)'); await quieto(); const s = await li.evaluateAll(x => x.map(e => e.getAttribute('aria-selected'))); ok(s.join() === 'true,false,true,false', s.join()); });
  await paso('trazos rápidos: no se pierde ninguno', async () => { await li0(); await B('Dibujar').click(); await quieto(); const b = await hoja(0).locator('.capa').boundingBox(); for (let k = 0; k < 4; k++) { await pg.mouse.move(b.x + 100 + k * 60, b.y + 480); await pg.mouse.down(); await pg.mouse.move(b.x + 130 + k * 60, b.y + 520, { steps: 4 }); await pg.mouse.up(); } await B('Mover y llenar').click(); await quieto(); await quieto(); const n = await hoja(0).locator('.objeto').count(); ok(n === 4, `quedaron ${n} de 4`); });
  await paso('clics muy seguidos: la página se sigue actualizando', async () => { const b = await hoja(0).locator('.capa').boundingBox(); await B('Dibujar').click(); await quieto(); for (let k = 0; k < 25; k++) { await pg.mouse.move(b.x + 60 + k * 3, b.y + 560); await pg.mouse.down(); await pg.mouse.up(); await pg.mouse.move(b.x + 62 + k * 3, b.y + 561); } await B('Mover y llenar').click(); await quieto(); await pg.waitForFunction(() => document.querySelectorAll('.pagina')[0].querySelectorAll('.objeto').length === 29); for (let k = 0; k < 25; k++) await B('Deshacer').click(); await pg.waitForFunction(() => document.querySelectorAll('.pagina')[0].querySelectorAll('.objeto').length === 4); });
  await paso('doble clic no pone dos firmas', async () => { await B('Firmar').click(); const b = await pg.locator('.lienzo').boundingBox(); await pg.mouse.move(b.x + 60, b.y + 60); await pg.mouse.down(); await pg.mouse.move(b.x + 200, b.y + 120, { steps: 5 }); await pg.mouse.up(); await B('Usar esta firma').click(); await quieto(); await hoja(0).locator('.capa').dblclick({ position: { x: 420, y: 650 } }); await quieto(); await quieto(); await pg.keyboard.press('Escape'); await quieto(); const n = await hoja(0).locator('.objeto').count(); ok(n === 5, `hay ${n - 4} firmas`); });
  await paso('vaciar un cuadro de texto no deja elegido otro objeto', async () => {
    await archivos(B('Abrir'), ej('completo.pdf')); await pg.waitForFunction(() => document.getElementById('b-deshacer').disabled); await quieto(); for (const [t, y] of [['uno', 500], ['dos', 600]]) { await B('Agregar texto').click(); await quieto(); await hoja(0).locator('.capa').click({ position: { x: 300, y } }); await pg.keyboard.type(t); await B('Mover y llenar').click(); await quieto(); await quieto(); }
    const o = hoja(0).locator('.objeto'); ok(await o.count() === 2, 'faltan cuadros'); await o.nth(0).click(); await quieto(); await o.nth(0).click(); await quieto(); await pg.locator('.escribiendo').fill(''); await pg.locator('#nombre').click(); await quieto(); await quieto(); await pg.keyboard.press('Delete'); await quieto(); await quieto(); ok(await o.count() === 1, `quedan ${await o.count()}`);
  });
  await paso('si un cambio no se puede guardar, lo escrito no se pierde', async () => {
    await B('Editar texto').click(); await quieto(); await hoja(0).locator('.zona').first().click(); await quieto(); await pg.keyboard.type(' ✅ largo'); await pg.keyboard.press('Enter'); await quieto(); await quieto(); const t = pg.locator('.escribiendo'); ok(await t.count() === 1 && (await t.inputValue()).includes('✅ largo'), 'se perdió'); await B('Descargar PDF').click(); await quieto(); await quieto(); ok(await pg.locator('dialog[open]').count() === 0, 'dejó descargar sin el cambio'); await B('Cancelar').click(); await quieto(); ok(await t.count() === 0, 'no cerró'); errores.splice(0, errores.length, ...errores.filter(e => !/No tengo una letra/.test(e)));
  });
  } else {
  await paso('PDF con clave', async () => { const f = path.join(dir, 'clave.pdf'); fs.writeFileSync(f, abrir(fs.readFileSync(ej('completo.pdf'))).saveToBuffer('encrypt=aes-256,user-password=abc,owner-password=xyz').asUint8Array()); await archivos(B('Abrir'), f); for (const c of ['mala', 'abc']) { await pg.locator('dialog input[type=password]').fill(c); await B('Aceptar').click(); await quieto(); } await pg.waitForSelector('#miniaturas li:nth-child(2)'); });
  await paso('formulario', async () => { await archivos(B('Abrir'), ej('formulario.pdf')); await pg.waitForSelector('.campo'); await pg.locator('.campo').nth(0).fill('José Núñez'); await pg.locator('.campo').nth(1).click(); await quieto(); await pg.locator('.campo').nth(2).selectOption('Pasto'); await quieto(); await foto('17-formulario'); const t = texto(await descargar('form.pdf')); ok(await pg.locator('.campo').nth(1).isChecked(), 'casilla'); const w = abrir(fs.readFileSync(path.join(dir, 'form.pdf'))).loadPage(0).getWidgets(); ok(w[0].getValue() === 'José Núñez' && w[2].getValue() === 'Pasto', t); });
  await paso('formulario: Tab pasa al campo siguiente y se puede seguir escribiendo', async () => { await archivos(B('Abrir'), ej('formulario.pdf')); await pg.waitForSelector('.campo'); await quieto(); await pg.locator('.campo').nth(0).click(); await pg.keyboard.type('Ana'); await pg.keyboard.press('Tab'); await quieto(); ok(await pg.evaluate(() => document.activeElement.classList.contains('campo') && document.activeElement.type === 'checkbox'), 'perdió el foco'); await pg.keyboard.press('Space'); await quieto(); await pg.keyboard.press('Tab'); await quieto(); ok(await pg.evaluate(() => document.activeElement.tagName === 'SELECT'), 'Tab saltó mal'); });
  await paso('editar una línea y pasar directo a otra', async () => {
    await archivos(B('Abrir'), ej('completo.pdf')); await pg.waitForSelector('#miniaturas li:nth-child(2)'); await B('Editar texto').click(); await quieto(); const zs = hoja(0).locator('.zona');
    await zs.nth(0).click(); await quieto(); await pg.keyboard.type(' uno'); await zs.nth(9).click(); await quieto(); await quieto(); ok(await pg.locator('.escribiendo').count() === 1, 'no quedó el cuadro abierto'); await pg.keyboard.type(' dos');
    await archivos(B('Abrir'), ej('formulario.pdf')); await quieto(); await B('Descargar PDF').click(); await pg.locator('dialog').getByRole('button', { name: 'Cancelar' }).click();
  });
  await paso('separar avisa si hay datos sin borrar', async () => { await archivos(B('Abrir'), ej('completo.pdf')); await pg.waitForSelector('#miniaturas li:nth-child(2)'); await B('Tapar datos').click(); await pg.getByLabel('Texto que quieres tapar').fill('79.456.123'); await B('Marcar todos').click(); await quieto(); await B('Separar').click(); await pg.getByText('siguen en el PDF').waitFor(); await pg.locator('dialog').getByRole('button', { name: 'Cancelar' }).click(); });
  await paso('Suprimir no borra algo de otra página', async () => { await B('Agregar texto').click(); await quieto(); await hoja(0).locator('.capa').click({ position: { x: 300, y: 560 } }); await pg.keyboard.type('Quédate'); await B('Mover y llenar').click(); await quieto(); await quieto(); const n = await hoja(0).locator('.objeto').count(); await hoja(0).locator('.objeto').last().click(); await quieto(); await pg.locator('#miniaturas li').nth(1).click(); await pg.keyboard.press('Delete'); await quieto(); await pg.locator('#miniaturas li').nth(0).click(); await quieto(); await quieto(); ok(n > 0 && await hoja(0).locator('.objeto').count() === n, 'se borró'); });
  if (srv) await paso('servidor: una dirección rara no lo apaga', async () => { const net = await import('node:net'); await new Promise(r => { const c = net.connect(PUERTO, '127.0.0.1', () => c.write('GET // HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n')); c.on('close', r).resume(); }); ok((await fetch(`http://127.0.0.1:${PUERTO}/hola`)).ok, 'se apagó'); ok((await fetch(`http://127.0.0.1:${PUERTO}/..%2fpackage.json`)).status >= 400, 'entrega archivos de afuera'); });
  await paso('internet lento: abrir antes de que cargue el motor no pierde el archivo', async () => {
    const http = await import('node:http'), lento = http.createServer(async (q, r) => { const x = await fetch(new URL('.' + q.url, SITIO)), d = Buffer.from(await x.arrayBuffer()); if (q.url.endsWith('.wasm')) await new Promise(f => setTimeout(f, 3000)); r.writeHead(x.status, { 'Content-Type': x.headers.get('content-type') ?? 'text/plain' }); r.end(d); });
    await new Promise(f => lento.listen(0, '127.0.0.1', f)); const p2 = await nav.newPage();
    try { await p2.goto(`http://127.0.0.1:${lento.address().port}/`); await p2.locator('#archivo').waitFor({ state: 'attached' }); const [c] = await Promise.all([p2.waitForEvent('filechooser'), p2.locator('#b-inicio').click()]); await c.setFiles(ej('completo.pdf')); await p2.getByText('Preparando el editor').waitFor({ timeout: 3000 }); await p2.waitForSelector('#miniaturas li:nth-child(2)', { timeout: 9000 }); ok(await p2.getByText('Preparando el editor').count() === 0, 'el aviso no se fue'); } finally { await p2.close(); lento.close(); }
  });
  await paso('ventana angosta', async () => { await pg.setViewportSize({ width: 700, height: 800 }); await quieto(); ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'se sale de la pantalla'); await foto('18-angosta'); });
  }
  await paso('nada salió a internet', async () => ok(!externos.length, externos.join(' ')));
  await paso('sin errores internos', async () => ok(!errores.length, errores.join(' | ')));
} finally { await nav.close(); srv?.kill(); console.log(mal ? `${mal} fallos` : 'Todo bien', dir); process.exitCode = mal ? 1 : 0; }
