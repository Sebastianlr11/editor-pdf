# Editor PDF

[![Probar y publicar](https://github.com/Sebastianlr11/editor-pdf/actions/workflows/publicar.yml/badge.svg)](https://github.com/Sebastianlr11/editor-pdf/actions/workflows/publicar.yml)

Editor de PDF completo que funciona en el navegador. Los archivos se procesan en tu propio computador: la app no los envía a ningún servidor.

**[Abrir la app](https://sebastianlr11.github.io/editor-pdf/)**

![Un contrato con texto cambiado y una firma](docs/editor.png)

## Qué hace

- **Cambiar el texto** que ya trae el PDF, por línea o por párrafo, con la misma letra cuando es posible.
- **Firmar** con una firma dibujada o una imagen, moverla y cambiarle el tamaño.
- **Organizar páginas**: unir archivos, separar, reordenar, girar, duplicar y quitar.
- **Agregar y marcar**: texto, imágenes, dibujos, notas, resaltado, subrayado y tachado.
- **Llenar formularios.**
- **Tapar datos** borrándolos del archivo, no solo cubriéndolos.
- **Leer páginas escaneadas** en español e inglés, y editar su texto.

## Usarlo en tu computador

Necesitas [Node.js](https://nodejs.org) 24 o más nuevo.

```bash
git clone https://github.com/Sebastianlr11/editor-pdf.git
cd editor-pdf
npm install
npm run build
npm start
```

Se abre en <http://127.0.0.1:4517>. En un Mac, después de la primera vez basta con hacer doble clic en `Abrir Editor PDF.command`.

### Diferencia entre la versión web y la local

La versión local puede usar las letras instaladas en tu Mac cuando el PDF no trae la que hace falta. La versión web no tiene acceso a ellas y usa una parecida.

## Límites

- La firma es visual; no incluye certificado digital.
- Al editar una página escaneada, el texto nuevo usa una letra parecida.
- No edita texto escrito en vertical con escritura asiática.
- Si debajo de una línea hay texto en una capa oculta, la app no la cambia y avisa.
- Al tapar datos, revisa el resultado antes de compartirlo. La app avisa si encuentra el mismo dato en otra parte del PDF.

## Desarrollo

| Comando | Para qué sirve |
| --- | --- |
| `npm run dev` | Abrir la app mientras se programa |
| `npm run build` | Crear la versión local en `dist` |
| `npm run build:web` | Crear la versión web en `dist-web` |
| `npm test` | Probar el motor |
| `npm run test:pantalla` | Usar la app en Chrome de principio a fin (requiere `build` y Google Chrome) |

Las pruebas usan letras de macOS.

| Carpeta | Contenido |
| --- | --- |
| `src/motor` | Lectura y cambios del PDF, dentro de un Web Worker |
| `src/ui` | Pantalla y herramientas |
| `servidor` | Servidor local, que solo responde a tu computador |
| `pruebas` | Pruebas del motor y de la pantalla |

Con cada cambio en `main`, GitHub usa la versión web en Chrome y, si todo pasa, la publica en GitHub Pages. Las pruebas completas en macOS corren aparte.

## Licencia

[AGPL-3.0 o posterior](LICENSE). Usa [MuPDF.js](https://mupdf.com) (AGPL-3.0), [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0) y [fflate](https://github.com/101arrowz/fflate) (MIT).
