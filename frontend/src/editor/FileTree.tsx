// FileTree: everything in the paper folder (GET /api/files `listing`), shown
// as folders the way a file explorer does (sec/, fig/, tab/ ...). Only git's
// own .git/ and the app's outputs under .rewrite/ are left out.
//
// Inside each folder, subfolders come first (A to Z), then the files of the
// paper in the order it includes them (the \input tree from the main file, so
// main.tex leads the top level and sec/ reads in section order), then every
// other file A to Z. Folders that hold a file of the paper start open, the
// rest (fig/, .rewrite/ ...) start closed; clicking a folder row opens or
// closes it, and a folder opens by itself when a file inside it is opened
// from elsewhere (a finding, the Problems list, a double-click on the PDF).
//
// Clicking a file:
// - text (.tex, .bib, .sty, .md ...): opens it in the editor;
// - paper.json: shows the Spec tab, its editor (the text editor cannot save it);
// - anything else (a figure PDF, an image): opens it in a new browser tab
//   (GET /api/file/raw), marked with ↗.
// Hovering a file shows its full path and, for a file of the paper, which file
// includes it. The list refreshes after a .tex file changes on disk, after
// "+ New file", and whenever the browser window regains focus (so a figure
// saved from another app shows up when you come back).
//
// "+ New file" at the bottom creates a file through POST /api/files/new: the
// folders in its path are created too, and a .tex file gets an \input line in
// the main file (before \end{document}). The new file is then opened in the
// editor.
import { useEffect, useMemo, useState } from 'react'
import { createFile, errorMessage, rawFileUrl, type FileEntry, type RepoListing } from '../api/client'
import { useStore } from '../state/store'

/** The spec file at the repo root: edited in the Spec tab, not the text editor. */
const SPEC_FILE = 'paper.json'

/** One file as the tree shows it. */
interface TreeFile {
  path: string
  binary: boolean
  /** Position in the paper's \input tree, or null for a file outside it. */
  order: number | null
  /** The file that \input-s this one (null for main or a file outside the tree). */
  includedBy: string | null
}

/** One folder of the tree. */
interface Folder {
  /** Repo-relative folder path ("" for the repo root, "sec", "sec/appendix"). */
  path: string
  folders: Map<string, Folder>
  files: TreeFile[]
  /** True when a file of the paper sits in it or below it: such folders start open. */
  holdsPaper: boolean
}

/** One visible line of the tree: a folder or a file. */
type TreeRow =
  | { kind: 'folder'; path: string; name: string; depth: number; open: boolean }
  | { kind: 'file'; file: TreeFile; name: string; depth: number }

function basename(path: string): string {
  return path.split('/').pop() ?? path
}

/** The folders that contain `path`: "a/b/c.tex" -> ["a", "a/b"]. */
function ancestors(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

/**
 * Nest the folder listing by path and mark the files of the paper. A file of
 * the \input tree missing from the listing (a truncated listing) is added.
 */
function buildFolders(listing: RepoListing, paperFiles: FileEntry[]): Folder {
  const root: Folder = { path: '', folders: new Map(), files: [], holdsPaper: false }
  const folderAt = (dir: string): Folder => {
    let folder = root
    for (const sub of [...ancestors(dir), dir].filter(Boolean)) {
      const name = basename(sub)
      let next = folder.folders.get(name)
      if (!next) {
        next = { path: sub, folders: new Map(), files: [], holdsPaper: false }
        folder.folders.set(name, next)
      }
      folder = next
    }
    return folder
  }
  const dirOf = (path: string) => ancestors(path).at(-1) ?? ''

  const order = new Map<string, FileEntry & { index: number }>()
  paperFiles.forEach((f, index) => {
    if (!order.has(f.path)) order.set(f.path, { ...f, index }) // a file included twice is listed once
  })
  for (const dir of listing.folders) folderAt(dir)
  const seen = new Set<string>()
  const add = (path: string, binary: boolean) => {
    if (seen.has(path)) return
    seen.add(path)
    const entry = order.get(path)
    folderAt(dirOf(path)).files.push({
      path,
      binary,
      order: entry ? entry.index : null,
      includedBy: entry ? entry.included_by : null,
    })
    if (entry) for (const dir of ancestors(path)) folderAt(dir).holdsPaper = true
  }
  for (const f of listing.files) add(f.path, f.binary)
  for (const f of paperFiles) add(f.path, false)
  return root
}

/** Files of the paper first, in document order; then the others A to Z. */
function compareFiles(a: TreeFile, b: TreeFile): number {
  if (a.order !== null && b.order !== null) return a.order - b.order
  if (a.order !== null) return -1
  if (b.order !== null) return 1
  return basename(a.path).localeCompare(basename(b.path))
}

/**
 * Flatten the folder tree into the rows to draw, skipping closed folders'
 * contents. `choices` holds the folders the author opened or closed by hand;
 * any other folder is open when it holds a file of the paper.
 */
function buildRows(root: Folder, choices: Map<string, boolean>): TreeRow[] {
  const rows: TreeRow[] = []
  const visit = (folder: Folder, depth: number) => {
    const names = [...folder.folders.keys()].sort((a, b) => a.localeCompare(b))
    for (const name of names) {
      const sub = folder.folders.get(name)!
      const open = choices.get(sub.path) ?? sub.holdsPaper
      rows.push({ kind: 'folder', path: sub.path, name, depth, open })
      if (open) visit(sub, depth + 1)
    }
    for (const file of [...folder.files].sort(compareFiles)) {
      rows.push({ kind: 'file', file, name: basename(file.path), depth })
    }
  }
  visit(root, 0)
  return rows
}

/** A small right-pointing chevron, turned down when the folder is open. */
function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`h-3 w-3 shrink-0 text-base-content/50 transition-transform ${open ? 'rotate-90' : ''}`}
      aria-hidden="true"
    >
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  )
}

export default function FileTree() {
  const files = useStore((s) => s.files)
  const listing = useStore((s) => s.listing)
  const mainFile = useStore((s) => s.mainFile)
  const openPath = useStore((s) => s.activeFile?.path ?? null)
  const openDirty = useStore((s) => s.activeFile?.dirty ?? false)
  const openFile = useStore((s) => s.openFile)
  const loadFiles = useStore((s) => s.loadFiles)
  const setActiveTab = useStore((s) => s.setActiveTab)

  // Refresh the listing when the browser window regains focus: files added
  // or removed outside the app (Finder, a plotting script) show up then.
  useEffect(() => {
    const refresh = () => {
      if (useStore.getState().repo) void loadFiles()
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [loadFiles])

  const root = useMemo(() => buildFolders(listing, files), [listing, files])

  // Folders the author opened or closed by hand (path -> open). Any other
  // folder follows its default (open when it holds a file of the paper). The
  // component stays mounted while other tabs are shown, so this survives
  // switching tabs.
  const [choices, setChoices] = useState<Map<string, boolean>>(() => new Map())
  const toggleFolder = (path: string, open: boolean) => setChoices((prev) => new Map(prev).set(path, !open))
  // A file opened from elsewhere (a finding, the Problems list, the PDF)
  // opens the folders it sits in, so the highlighted row is visible. This is
  // React's "adjust state when a prop changes" pattern: compare with the
  // last open file during render instead of in an effect.
  const [lastOpenPath, setLastOpenPath] = useState(openPath)
  if (openPath !== lastOpenPath) {
    setLastOpenPath(openPath)
    // Mark every enclosing folder open (those open by default included: a
    // folder that starts closed, like fig/, must open too).
    const hidden = openPath ? ancestors(openPath).filter((dir) => choices.get(dir) !== true) : []
    if (hidden.length > 0) {
      const next = new Map(choices)
      for (const dir of hidden) next.set(dir, true)
      setChoices(next)
    }
  }

  const rows = useMemo(() => buildRows(root, choices), [root, choices])

  /** What a click on a file does: see the header. */
  const activate = (file: TreeFile) => {
    if (file.path === SPEC_FILE) setActiveTab('spec')
    else if (file.binary) window.open(rawFileUrl(file.path), '_blank', 'noopener')
    else void openFile(file.path)
  }

  // The "+ New file" form.
  const [adding, setAdding] = useState(false)
  const [newPath, setNewPath] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const cancelAdd = () => {
    setAdding(false)
    setNewPath('')
    setCreateError(null)
  }
  const submitAdd = async () => {
    const path = newPath.trim()
    if (!path) {
      setCreateError('Enter a path, for example sections/related.tex')
      return
    }
    setCreating(true)
    setCreateError(null)
    try {
      const created = await createFile(path)
      await loadFiles()
      await openFile(created.path)
      cancelAdd()
    } catch (err) {
      setCreateError(errorMessage(err))
    } finally {
      setCreating(false)
    }
  }

  return (
    <nav className="flex h-full flex-col overflow-y-auto bg-base-200/60 py-2 text-sm" data-testid="file-tree">
      <div className="px-3 pb-1 text-xs font-semibold tracking-wide text-base-content/50 uppercase">Files</div>
      {rows.length === 0 && <div className="px-3 py-2 text-base-content/50">No files</div>}
      <ul>
        {rows.map((row) => {
          // 8px base padding plus 14px per folder level; the 12px chevron
          // slot keeps folder and file names at one level aligned.
          const indent = { paddingLeft: 8 + row.depth * 14 }
          if (row.kind === 'folder') {
            return (
              <li key={`dir:${row.path}`}>
                <button
                  type="button"
                  data-testid="file-tree-folder"
                  data-folder={row.path}
                  aria-expanded={row.open}
                  title={`${row.path}/`}
                  onClick={() => toggleFolder(row.path, row.open)}
                  className="flex w-full items-center gap-1 truncate py-1 pr-2 text-left text-base-content/80 hover:bg-base-300"
                  style={indent}
                >
                  <Chevron open={row.open} />
                  <span className="truncate">{row.name}</span>
                </button>
              </li>
            )
          }
          const { file } = row
          const active = file.path === openPath
          const tooltip = [
            file.path,
            file.includedBy && file.includedBy !== mainFile ? `included by ${file.includedBy}` : null,
            file.path === SPEC_FILE ? 'the paper spec: opens the Spec tab' : null,
            file.binary ? 'opens in a new browser tab' : null,
          ]
            .filter(Boolean)
            .join('\n')
          return (
            <li key={file.path}>
              <button
                type="button"
                data-path={file.path}
                data-binary={file.binary || undefined}
                title={tooltip}
                onClick={() => activate(file)}
                className={`flex w-full items-center gap-1 truncate py-1 pr-2 text-left hover:bg-base-300 ${
                  active ? 'bg-base-300 font-medium' : ''
                }`}
                style={indent}
              >
                <span className="w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{row.name}</span>
                {file.binary && (
                  <span className="shrink-0 text-xs text-base-content/40" aria-hidden="true">
                    ↗
                  </span>
                )}
                {file.path === mainFile && <span className="badge badge-xs badge-primary badge-soft">main</span>}
                {active && openDirty && <span className="text-warning" aria-label="unsaved changes">●</span>}
              </button>
            </li>
          )
        })}
      </ul>
      {listing.truncated && (
        <p className="px-3 py-1 text-xs text-base-content/50" data-testid="file-tree-truncated">
          This folder is too big to list in full; only the first 5000 entries are shown.
        </p>
      )}
      <div className="mt-auto px-2 pt-2">
        {adding ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void submitAdd()
            }}
            data-testid="new-file-form"
          >
            <input
              autoFocus
              className="input input-xs w-full font-mono"
              placeholder="sections/related.tex"
              value={newPath}
              onChange={(e) => setNewPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') cancelAdd()
              }}
              aria-label="New file path"
              data-testid="new-file-path"
            />
            {createError && (
              <div className="mt-1 text-xs text-error" role="alert" data-testid="new-file-error">
                {createError}
              </div>
            )}
            <div className="mt-1 flex items-center gap-1">
              <button type="submit" className="btn btn-xs btn-primary" disabled={creating} data-testid="new-file-create">
                {creating && <span className="loading loading-xs loading-spinner" />}
                Create
              </button>
              <button type="button" className="btn btn-ghost btn-xs" onClick={cancelAdd} disabled={creating}>
                Cancel
              </button>
            </div>
            <p className="mt-1 text-[11px] leading-tight text-base-content/50">
              Folders in the path are created. A .tex file is also \input from {mainFile ?? 'the main file'}.
            </p>
          </form>
        ) : (
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setAdding(true)} data-testid="new-file-button">
            + New file
          </button>
        )}
      </div>
    </nav>
  )
}
