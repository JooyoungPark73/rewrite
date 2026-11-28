// pdf.js, set up once for the whole app.
//
// - `pdfjs` is the core library (parsing, canvas rendering).
// - `pdf_viewer.mjs` is pdf.js's own viewer toolkit. We use four of its
//   pieces, the same ones Firefox's PDF viewer uses, so text selection and
//   links behave like a normal PDF viewer:
//     TextLayerBuilder        invisible, selectable text laid over each page
//     AnnotationLayerBuilder  clickable links laid over each page
//     PDFLinkService          follows a link: an internal one (\ref, \cite)
//                             scrolls the viewer, an external URL opens a tab
//     EventBus                the message bus PDFLinkService expects
//   pdf_viewer.mjs reads the core library from `globalThis.pdfjsLib` when it
//   loads, so this module sets that global *before* importing it. ES modules
//   run their imports in source order, which guarantees the order here.
import * as pdfjs from 'pdfjs-dist'

;(globalThis as { pdfjsLib?: typeof pdfjs }).pdfjsLib = pdfjs

// pdf.js parses PDFs in a Web Worker. Vite turns this `new URL(...,
// import.meta.url)` into the URL of the worker file: served from node_modules
// in dev, copied into dist/assets with a hashed name by `npm run build`.
pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()

export { pdfjs }
