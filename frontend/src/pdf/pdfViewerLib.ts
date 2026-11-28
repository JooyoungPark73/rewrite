// The pieces of pdf.js's viewer toolkit we use (see pdf/pdfjs.ts for why).
// `./pdfjs` must stay the first import: it sets `globalThis.pdfjsLib`, which
// pdf_viewer.mjs reads while it loads.
import './pdfjs'

export {
  AnnotationLayerBuilder,
  EventBus,
  LinkTarget,
  PDFLinkService,
  TextLayerBuilder,
} from 'pdfjs-dist/web/pdf_viewer.mjs'
