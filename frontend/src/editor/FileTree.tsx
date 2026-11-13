// FileTree: the files of the paper, as resolved by the backend from the
// main file's \input / \include / \bibliography commands (GET /api/files),
// shown as folders the way a file explorer does (sec/, fig/, tab/ ...).
//
// Inside each folder, subfolders come first (A to Z), then the files in the
// order the paper includes them (the backend lists files depth-first from the
// main file, so main.tex leads the top level and sec/ reads in section order).
// Folders start open; clicking a folder row collapses or expands it, and a
// folder opens again by itself when a file inside it is opened from elsewhere
// (a finding, the Problems list, a double-click on the PDF).
// Hovering a file shows its full path and which file includes it.
// Clicking a file opens it in the editor.
//
// "+ New file" at the bottom creates a file through POST /api/files/new: the
// folders in its path are created too, and a .tex file gets an \input line in
// the main file (before \end{document}) so it appears in this list at once.
// The new file is then opened in the editor.
import { useMemo, useState } from 'react'
import { createFile, errorMessage, type FileEntry } from '../api/client'
import { useStore } from '../state/store'

/** One folder of the tree, built from the paths of the files under it. */
interface Folder {
  /** Repo-relative folder path ("" for the repo root, "sec", "sec/appendix"). */
  path: string
  folders: Map<string, Folder>
  /** Files directly in this folder, in the backend's (document) order. */
  files: FileEntry[]
}

/** One visible line of the tree: a folder or a file. */
type TreeRow =
  | { kind: 'folder'; path: string; name: string; depth: number; open: boolean }
  | { kind: 'file'; path: string; name: string; depth: number; includedBy: string | null }

function basename(path: string): string {
  return path.split('/').pop() ?? path
}

/** The folders that contain `path`: "a/b/c.tex" -> ["a", "a/b"]. */
function ancestors(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

/** Group the flat file list into nested folders by path. */
function buildFolders(files: FileEntry[]): Folder {
  const root: Folder = { path: '', folders: new Map(), files: [] }
  const seen = new Set<string>()
  for (const f of files) {
    if (seen.has(f.path)) continue // a file included twice is listed once
    seen.add(f.path)
    let folder = root
    for (const dir of ancestors(f.path)) {
      const name = basename(dir)
      let next = folder.folders.get(name)
      if (!next) {
        next = { path: dir, folders: new Map(), files: [] }
        folder.folders.set(name, next)
      }
      folder = next
    }
    folder.files.push(f)
  }
  return root
}

/** Flatten the folder tree into the rows to draw, skipping collapsed folders' contents. */
function buildRows(root: Folder, collapsed: Set<string>): TreeRow[] {
  const rows: TreeRow[] = []
  const visit = (folder: Folder, depth: number) => {
    const names = [...folder.folders.keys()].sort((a, b) => a.localeCompare(b))
    for (const name of names) {
      const sub = folder.folders.get(name)!
      const open = !collapsed.has(sub.path)
      rows.push({ kind: 'folder', path: sub.path, name, depth, open })
      if (open) visit(sub, depth + 1)
    }
    for (const f of folder.files) {
      rows.push({ kind: 'file', path: f.path, name: basename(f.path), depth, includedBy: f.included_by })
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
  const mainFile = useStore((s) => s.mainFile)
  const openPath = useStore((s) => s.activeFile?.path ?? null)
  const openDirty = useStore((s) => s.activeFile?.dirty ?? false)
  const openFile = useStore((s) => s.openFile)
  const loadFiles = useStore((s) => s.loadFiles)

  // Folders the author has collapsed, by path. Everything else is open, so a
  // newly created folder shows its file at once. The component stays mounted
  // while other tabs are shown, so this survives switching tabs.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const toggleFolder = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  // A file opened from elsewhere (a finding, the Problems list, the PDF)
  // opens the folders it sits in, so the highlighted row is visible. This is
  // React's "adjust state when a prop changes" pattern: compare with the
  // last open file during render instead of in an effect.
  const [lastOpenPath, setLastOpenPath] = useState(openPath)
  if (openPath !== lastOpenPath) {
    setLastOpenPath(openPath)
    const hidden = openPath ? ancestors(openPath).filter((dir) => collapsed.has(dir)) : []
    if (hidden.length > 0) setCollapsed(new Set([...collapsed].filter((dir) => !hidden.includes(dir))))
  }

  const root = useMemo(() => buildFolders(files), [files])
  const rows = useMemo(() => buildRows(root, collapsed), [root, collapsed])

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
                  onClick={() => toggleFolder(row.path)}
                  className="flex w-full items-center gap-1 truncate py-1 pr-2 text-left text-base-content/80 hover:bg-base-300"
                  style={indent}
                >
                  <Chevron open={row.open} />
                  <span className="truncate">{row.name}</span>
                </button>
              </li>
            )
          }
          const active = row.path === openPath
          const tooltip =
            row.includedBy && row.includedBy !== mainFile ? `${row.path}\nincluded by ${row.includedBy}` : row.path
          return (
            <li key={row.path}>
              <button
                type="button"
                data-path={row.path}
                title={tooltip}
                onClick={() => void openFile(row.path)}
                className={`flex w-full items-center gap-1 truncate py-1 pr-2 text-left hover:bg-base-300 ${
                  active ? 'bg-base-300 font-medium' : ''
                }`}
                style={indent}
              >
                <span className="w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{row.name}</span>
                {row.path === mainFile && <span className="badge badge-xs badge-primary badge-soft">main</span>}
                {active && openDirty && <span className="text-warning" aria-label="unsaved changes">●</span>}
              </button>
            </li>
          )
        })}
      </ul>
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
              Folders in the path are created. A .tex file is also \input from {mainFile ?? 'the main file'} so it shows
              here.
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
