// useEditorPanes: the resizable panes of the Editor tab (App.tsx):
//
//   file list | editor | findings column (optional) | PDF
//
// Each `|` is a <Splitter> the author can drag. Sizes are remembered per
// browser (layout/usePaneSize.ts):
// - the file list and the findings column in pixels;
// - the PDF as a share of the main area's width, so it keeps its proportion
//   when the window is resized. There are two shares, one used while the
//   findings column is open and one while it is closed, because the PDF gives
//   room to the column when it opens (38% vs 45% by default).
// The editor keeps at least EDITOR_MIN_PX: a divider stops before squeezing it
// further. Double-clicking a divider restores that pane's default size.
import { useRef } from 'react'
import { usePaneSize } from './usePaneSize'

const TREE_DEFAULT_PX = 224
const TREE_MIN_PX = 140
const TREE_MAX_PX = 480
const FINDINGS_DEFAULT_PX = 320
const FINDINGS_MIN_PX = 220
const FINDINGS_MAX_PX = 640
const PDF_DEFAULT_SHARE = 0.45
const PDF_DEFAULT_SHARE_WITH_FINDINGS = 0.38
const PDF_MIN_SHARE = 0.15
const PDF_MAX_SHARE = 0.8
const EDITOR_MIN_PX = 280

/** `value` limited to [min, max]; `min` wins when the window is too small for both. */
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

/** What a <Splitter> needs: see layout/Splitter.tsx. */
export interface SplitterHandlers {
  onDrag: (clientX: number) => void
  onStep: (deltaPx: number) => void
  onReset: () => void
}

export function useEditorPanes(findingsShown: boolean) {
  // <main> (holds the Editor tab and the PDF) and the Editor tab's own box.
  const mainRef = useRef<HTMLElement>(null)
  const editorTabRef = useRef<HTMLDivElement>(null)

  const [treeWidth, setTreeWidth] = usePaneSize('rewrite.pane.files', TREE_DEFAULT_PX)
  const [findingsWidth, setFindingsWidth] = usePaneSize('rewrite.pane.findings', FINDINGS_DEFAULT_PX)
  const [shareAlone, setShareAlone] = usePaneSize('rewrite.pane.pdf', PDF_DEFAULT_SHARE)
  const [shareWithFindings, setShareWithFindings] = usePaneSize(
    'rewrite.pane.pdfWithFindings',
    PDF_DEFAULT_SHARE_WITH_FINDINGS,
  )
  const pdfShare = findingsShown ? shareWithFindings : shareAlone
  const setPdfShare = findingsShown ? setShareWithFindings : setShareAlone
  const findingsSpace = findingsShown ? findingsWidth : 0

  // Limits that keep the editor at least EDITOR_MIN_PX wide.
  const clampTree = (w: number) => {
    const tab = editorTabRef.current?.clientWidth ?? Infinity
    return clamp(w, TREE_MIN_PX, Math.min(TREE_MAX_PX, tab - findingsSpace - EDITOR_MIN_PX))
  }
  const clampFindings = (w: number) => {
    const tab = editorTabRef.current?.clientWidth ?? Infinity
    return clamp(w, FINDINGS_MIN_PX, Math.min(FINDINGS_MAX_PX, tab - treeWidth - EDITOR_MIN_PX))
  }
  const mainWidth = () => mainRef.current?.clientWidth || 1
  const clampShare = (share: number) => {
    const maxByEditor = 1 - (treeWidth + findingsSpace + EDITOR_MIN_PX) / mainWidth()
    return clamp(share, PDF_MIN_SHARE, Math.min(PDF_MAX_SHARE, maxByEditor))
  }

  // Divider right of the file list: the list ends at the pointer.
  const treeSplitter: SplitterHandlers = {
    onDrag: (x) => setTreeWidth(clampTree(x - (editorTabRef.current?.getBoundingClientRect().left ?? 0))),
    onStep: (d) => setTreeWidth(clampTree(treeWidth + d)),
    onReset: () => setTreeWidth(TREE_DEFAULT_PX),
  }
  // Divider left of the findings column, which ends at the Editor tab's right edge.
  const findingsSplitter: SplitterHandlers = {
    onDrag: (x) => setFindingsWidth(clampFindings((editorTabRef.current?.getBoundingClientRect().right ?? x) - x)),
    onStep: (d) => setFindingsWidth(clampFindings(findingsWidth - d)),
    onReset: () => setFindingsWidth(FINDINGS_DEFAULT_PX),
  }
  // Divider left of the PDF, which ends at the window's right edge.
  const pdfSplitter: SplitterHandlers = {
    onDrag: (x) => {
      const rect = mainRef.current?.getBoundingClientRect()
      if (rect && rect.width > 0) setPdfShare(clampShare((rect.right - x) / rect.width))
    },
    onStep: (d) => setPdfShare(clampShare(pdfShare - d / mainWidth())),
    onReset: () => setPdfShare(findingsShown ? PDF_DEFAULT_SHARE_WITH_FINDINGS : PDF_DEFAULT_SHARE),
  }

  return {
    mainRef,
    editorTabRef,
    treeWidth,
    findingsWidth,
    /** CSS width of the PDF beside the editor, e.g. "45%". */
    pdfWidth: `${(pdfShare * 100).toFixed(2)}%`,
    treeSplitter,
    findingsSplitter,
    pdfSplitter,
  }
}
