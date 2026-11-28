// Headless smoke test of the phase 1 UI against the mock backend.
//
// Covers: the file tree, opening a file, edit + Ctrl-S (PUT /api/file, dirty
// marker clears, debounced compile follows), Compile -> error list -> click
// opens the right file at the right line, PDF rendering, the Open dialog's
// inline error, and the narrow-screen PDF tab.
import { expect, test, type Page } from '@playwright/test'
import { MOCK_URL } from '../playwright.config.ts'

// Console errors other than the expected 404 for /api/pdf before the first
// compile mean something is broken (e.g. the pdf.js worker failed to load).
function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/404 \(Not Found\)/.test(msg.text())) errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(err.message))
  return errors
}

test.beforeEach(async ({ request }) => {
  await request.post(`${MOCK_URL}/__mock/reset`)
})

test('file tree lists main.tex and both \\input files', async ({ page }) => {
  await page.goto('/')
  const tree = page.getByTestId('file-tree')
  await expect(tree.locator('[data-path="main.tex"]')).toBeVisible()
  await expect(tree.locator('[data-path="sections/intro.tex"]')).toBeVisible()
  await expect(tree.locator('[data-path="sections/method.tex"]')).toBeVisible()
  // main.tex is marked, and opened by default.
  await expect(tree.locator('[data-path="main.tex"]')).toContainText('main')
  // The browser tab names the paper (two papers = two servers = two tabs).
  await expect(page).toHaveTitle('mock-paper · rewrite')
  await expect(page.getByTestId('open-file-name')).toHaveText('main.tex')
  // Health chips render from GET /api/health.
  await expect(page.getByTestId('health-chips')).toContainText('latexmk')
  await expect(page.getByTestId('socket-status')).toHaveAttribute('title', 'Live updates: open')
})

test('file tree groups files into folders that collapse and expand', async ({ page }) => {
  await page.goto('/')
  const tree = page.getByTestId('file-tree')
  const sections = tree.locator('[data-testid="file-tree-folder"][data-folder="sections"]')
  // Folders first, then the files of the paper in document order, then the
  // other files A to Z. A folder with files of the paper starts open, fig/
  // (only a figure PDF) starts closed.
  const order = await tree
    .locator('[data-folder], [data-path]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-folder') ?? e.getAttribute('data-path')))
  expect(order).toEqual(['fig', 'sections', 'sections/intro.tex', 'sections/method.tex', 'main.tex', 'notes.md', 'paper.json'])
  await expect(sections).toHaveAttribute('aria-expanded', 'true')
  await expect(tree.locator('[data-folder="fig"]')).toHaveAttribute('aria-expanded', 'false')
  // Collapse hides the folder's files; main.tex stays.
  await sections.click()
  await expect(sections).toHaveAttribute('aria-expanded', 'false')
  await expect(tree.locator('[data-path="sections/intro.tex"]')).toHaveCount(0)
  await expect(tree.locator('[data-path="main.tex"]')).toBeVisible()
  // Expand brings them back.
  await sections.click()
  await expect(tree.locator('[data-path="sections/intro.tex"]')).toBeVisible()
})

test('file tree lists the whole paper folder: a figure opens in a browser tab, notes in the editor, paper.json in Spec', async ({
  page,
}) => {
  await page.goto('/')
  const tree = page.getByTestId('file-tree')
  await expect(page.getByTestId('open-file-name')).toHaveText('main.tex')

  // A binary file: a new browser tab with its bytes, the editor stays on main.tex.
  await tree.locator('[data-folder="fig"]').click()
  const figure = tree.locator('[data-path="fig/teaser.pdf"]')
  await expect(figure).toHaveAttribute('data-binary', 'true')
  // (Headless Chromium may download the PDF rather than show it, so check
  // the new tab's request instead of what it displays.)
  const raw = page.context().waitForEvent('request', (r) => r.url().includes('/api/file/raw?path=fig%2Fteaser.pdf'))
  const popup = page.waitForEvent('popup')
  await figure.click()
  await popup
  expect((await (await raw).response())?.status()).toBe(200)
  await expect(page.getByTestId('open-file-name')).toHaveText('main.tex')

  // A text file outside the \input tree opens in the editor.
  await tree.locator('[data-path="notes.md"]').click()
  await expect(page.getByTestId('open-file-name')).toHaveText('notes.md')
  await expect(page.locator('.cm-content')).toContainText('Not part of the paper.')

  // paper.json is edited in the Spec tab, not as text.
  await tree.locator('[data-path="paper.json"]').click()
  await expect(page.getByRole('tab', { name: 'Spec' })).toHaveAttribute('aria-selected', 'true')
})

test('a file opened from elsewhere opens its closed folder in the tree', async ({ page }) => {
  await page.goto('/')
  const tree = page.getByTestId('file-tree')
  const sections = tree.locator('[data-folder="sections"]')
  await sections.click()
  await expect(sections).toHaveAttribute('aria-expanded', 'false')
  // The Problems list (after a compile) points into sections/method.tex.
  await page.getByRole('button', { name: 'Compile' }).click()
  await page.getByTestId('error-row').filter({ hasText: 'Undefined control sequence' }).click()
  await expect(page.getByTestId('open-file-name')).toHaveText('sections/method.tex')
  await expect(sections).toHaveAttribute('aria-expanded', 'true')
  await expect(tree.locator('[data-path="sections/method.tex"]')).toBeVisible()
})

test('open a file, edit, Ctrl-S saves, dirty marker clears, compile follows', async ({ page, request }) => {
  const consoleErrors = collectConsoleErrors(page)
  await page.goto('/')
  await page.getByTestId('file-tree').locator('[data-path="sections/intro.tex"]').click()
  await expect(page.getByTestId('open-file-name')).toHaveText('sections/intro.tex')
  const content = page.locator('.cm-content')
  await expect(content).toContainText('\\section{Introduction}')

  await content.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('Added by the smoke test.')
  await expect(page.getByTestId('dirty-marker')).toBeVisible()

  const put = page.waitForRequest((r) => r.url().endsWith('/api/file') && r.method() === 'PUT')
  // Save should be followed by a compile after the 800 ms debounce, with no click.
  const autoCompile = page.waitForRequest((r) => r.url().endsWith('/api/compile') && r.method() === 'POST')
  await page.keyboard.press('ControlOrMeta+s')
  await put
  await expect(page.getByTestId('dirty-marker')).toHaveCount(0)

  const saves = (await (await request.get(`${MOCK_URL}/__mock/saves`)).json()) as { path: string; content: string }[]
  expect(saves).toHaveLength(1)
  expect(saves[0].path).toBe('sections/intro.tex')
  expect(saves[0].content).toContain('Added by the smoke test.')

  await autoCompile
  await expect(page.getByTestId('error-count')).toHaveText('1')
  expect(consoleErrors).toEqual([])
})

test('Compile shows the error; clicking it opens the file at the line', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('open-file-name')).toHaveText('main.tex')
  await page.getByRole('button', { name: 'Compile' }).click()

  const row = page.getByTestId('error-row').filter({ hasText: 'Undefined control sequence' })
  await expect(row).toContainText('sections/method.tex:4')
  await row.click()

  await expect(page.getByTestId('open-file-name')).toHaveText('sections/method.tex')
  // The cursor line is highlighted in both the gutter and the text.
  await expect(page.locator('.cm-activeLineGutter')).toHaveText('4')
  await expect(page.locator('.cm-activeLine')).toContainText('\\undefinedmacro')
})

test('PDF pane shows a placeholder before compiling and pages after', async ({ page }) => {
  const consoleErrors = collectConsoleErrors(page)
  await page.goto('/')
  const viewer = page.getByTestId('pdf-viewer')
  await expect(viewer).toContainText('No PDF yet — compile')

  await page.getByRole('button', { name: 'Compile' }).click()
  await expect(page.getByTestId('pdf-page-count')).toHaveText('2 pages')
  const canvas = viewer.locator('canvas').first()
  await expect(canvas).toBeVisible()
  const box = await canvas.boundingBox()
  expect(box?.width ?? 0).toBeGreaterThan(0)
  expect(box?.height ?? 0).toBeGreaterThan(0)
  // The bitmap is drawn (width set by the renderer) once pdf.js finishes.
  await expect.poll(() => canvas.evaluate((c) => (c as HTMLCanvasElement).width)).toBeGreaterThan(0)
  // And it is not blank: the mock PDF has a blue bar near the top.
  const hasInk = await canvas.evaluate((c) => {
    const el = c as HTMLCanvasElement
    const data = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data
    for (let i = 0; i < data.length; i += 4) if (data[i] < 200 || data[i + 1] < 200) return true
    return false
  })
  expect(hasInk).toBe(true)
  expect(consoleErrors).toEqual([])
})

test('Open dialog shows the backend detail error inline', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('repo-path').click()
  const input = page.getByLabel('Repo path')
  await input.fill('/no/such/repo')
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(page.getByTestId('open-repo-error')).toContainText('has no .rewrite/ directory')

  // Init + Open on the same path succeeds and closes the dialog.
  await page.getByRole('button', { name: 'Init + Open' }).click()
  await expect(page.getByTestId('open-repo-error')).toHaveCount(0)
  await expect(page.getByTestId('repo-path')).toHaveText('/no/such/repo')
})

test('narrow screens show the PDF only in the PDF tab', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 })
  await page.goto('/')
  await expect(page.getByTestId('editor')).toBeVisible()
  await expect(page.getByTestId('pdf-viewer')).toBeHidden()
  await page.getByRole('tab', { name: 'PDF' }).click()
  await expect(page.getByTestId('pdf-viewer')).toBeVisible()
  await expect(page.getByTestId('editor')).toBeHidden()
})

test('Open dialog: Browse… walks folders (Up, Home, enter, Choose) and the chosen path opens', async ({ page, request }) => {
  // The mock's fake tree: /Users/me/papers/my-paper; make that one an initialised repo.
  await request.post(`${MOCK_URL}/__mock/repo`, { data: { path: '/Users/me/papers/my-paper' } })
  await page.goto('/')
  await page.getByTestId('repo-path').click()
  await page.getByTestId('repo-browse').click()
  const browser = page.getByTestId('dir-browser')
  await expect(browser).toBeVisible()
  // Starts at home (the typed path, if any, is not a directory in the mock).
  await expect(browser.getByTestId('dir-current')).toHaveText('/Users/me')
  await expect(browser.getByTestId('dir-entry')).toHaveCount(2)
  // Up to /Users, Home back again.
  await browser.getByTestId('dir-up').click()
  await expect(browser.getByTestId('dir-current')).toHaveText('/Users')
  await browser.getByTestId('dir-home').click()
  await expect(browser.getByTestId('dir-current')).toHaveText('/Users/me')
  // Enter papers: my-paper carries the "paper repo" badge, draft only ".tex".
  await browser.locator('[data-testid="dir-entry"][data-path="/Users/me/papers"]').click()
  await expect(browser.getByTestId('dir-current')).toHaveText('/Users/me/papers')
  const paper = browser.locator('[data-testid="dir-entry"][data-path="/Users/me/papers/my-paper"]')
  await expect(paper).toHaveAttribute('data-initialized', 'true')
  await expect(paper).toContainText('paper repo')
  await expect(browser.locator('[data-testid="dir-entry"][data-path="/Users/me/papers/draft"]')).toContainText('.tex')
  // Enter my-paper and choose it: the path field is filled and the browser closes.
  await paper.click()
  await expect(browser.getByTestId('dir-current')).toHaveText('/Users/me/papers/my-paper')
  await browser.getByTestId('dir-choose').click()
  await expect(browser).toHaveCount(0)
  await expect(page.getByLabel('Repo path')).toHaveValue('/Users/me/papers/my-paper')
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(page.getByTestId('repo-path')).toHaveText('/Users/me/papers/my-paper')
})

test('Open dialog: the per-row Choose button fills the path without entering the folder', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('repo-path').click()
  await page.getByTestId('repo-browse').click()
  const browser = page.getByTestId('dir-browser')
  await browser.locator('[data-testid="dir-entry-choose"][data-path="/Users/me/papers"]').click()
  await expect(browser).toHaveCount(0)
  await expect(page.getByLabel('Repo path')).toHaveValue('/Users/me/papers')
  // A missing endpoint answer shows up inline rather than breaking the dialog.
  await page.getByLabel('Repo path').fill('/nowhere/at/all')
  await page.getByTestId('repo-browse').click()
  await expect(page.getByTestId('dir-browser').getByTestId('dir-current')).toHaveText('/Users/me')
})

test('Files column: "+ New file" creates the file, \\inputs it from main.tex, lists and opens it', async ({ page, request }) => {
  await page.goto('/')
  const tree = page.getByTestId('file-tree')
  await tree.getByTestId('new-file-button').click()
  const input = tree.getByTestId('new-file-path')
  // Empty path: an inline error, nothing created.
  await tree.getByTestId('new-file-create').click()
  await expect(tree.getByTestId('new-file-error')).toContainText('Enter a path')
  await input.fill('sections/related/work.tex')
  await input.press('Enter')
  // Listed under main.tex and opened in the editor.
  await expect(tree.locator('[data-path="sections/related/work.tex"]')).toBeVisible()
  await expect(page.getByTestId('open-file-name')).toHaveText('sections/related/work.tex')
  await expect(tree.getByTestId('new-file-form')).toHaveCount(0)
  const main = await (await request.get(`${MOCK_URL}/api/file?path=main.tex`)).json()
  expect(main.content).toContain('\\input{sections/related/work}\n\n\\end{document}')
  // The same path again: the backend's 409 shows inline and the form stays open.
  await tree.getByTestId('new-file-button').click()
  await tree.getByTestId('new-file-path').fill('sections/related/work.tex')
  await tree.getByTestId('new-file-create').click()
  await expect(tree.getByTestId('new-file-error')).toContainText('already exists')
  await tree.getByTestId('new-file-path').press('Escape')
  await expect(tree.getByTestId('new-file-form')).toHaveCount(0)
})
