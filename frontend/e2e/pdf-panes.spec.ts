// Headless tests against the mock backend for:
// - the PDF's text layer (select and copy text) and link layer (an internal
//   link scrolls to its target, an external one opens in a new tab);
// - the forward-SyncTeX highlight fading out by itself;
// - the draggable dividers between the Editor tab's panes, remembered across
//   reloads and reset by double-click.
//
// The mock PDF (mock/server.mjs, makePdf) has two pages; page 1 carries the
// text "A Mock Paper", a "See page 2" link to the top of page 2 and a link to
// https://example.com/.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { MOCK_URL } from '../playwright.config.ts'

test.beforeEach(async ({ request }) => {
  await request.post(`${MOCK_URL}/__mock/reset`)
})

/** Load the app and compile, so the PDF is on screen. */
async function openAppWithPdf(page: Page) {
  await page.goto('/')
  await expect(page.getByTestId('open-file-name')).toHaveText('main.tex')
  await page.getByRole('button', { name: 'Compile' }).click()
  await expect(page.getByTestId('pdf-page-count')).toHaveText('2 pages')
}

const width = async (locator: Locator) => (await locator.boundingBox())!.width

/** Drag a divider sideways by `dx` CSS pixels. */
async function dragBy(page: Page, splitter: Locator, dx: number) {
  const box = (await splitter.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + Math.min(200, box.height / 2)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 6 })
  await page.mouse.up()
}

test('PDF text can be selected: the text layer sits over the canvas', async ({ page }) => {
  await openAppWithPdf(page)
  const title = page.locator('[data-page="1"] .textLayer span', { hasText: 'A Mock Paper' })
  await expect(title).toHaveCount(1)
  // Drag across the title: the browser selection holds the PDF's text.
  const box = (await title.boundingBox())!
  await page.mouse.move(box.x + 1, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 })
  await page.mouse.up()
  expect(await page.evaluate(() => window.getSelection()?.toString())).toContain('Mock Paper')
})

test('PDF links: an internal link scrolls to its target, an external one opens a new tab', async ({ page }) => {
  await openAppWithPdf(page)
  const links = page.locator('[data-page="1"] .annotationLayer .linkAnnotation a')
  await expect(links).toHaveCount(2)
  // External: a new tab, never navigating the app itself away.
  const external = links.filter({ has: page.locator('xpath=self::a[starts-with(@href, "https:")]') })
  await expect(external).toHaveAttribute('href', 'https://example.com/')
  await expect(external).toHaveAttribute('target', '_blank')

  // Internal: page 2's top edge ends up near the top of the PDF pane.
  const pane = page.getByTestId('pdf-pages')
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(0)
  await links.filter({ has: page.locator('xpath=self::a[starts-with(@href, "#")]') }).click()
  await expect
    .poll(async () => {
      const paneTop = (await pane.boundingBox())!.y
      const pageTop = (await page.locator('[data-page="2"]').boundingBox())!.y
      return Math.round(pageTop - paneTop)
    })
    .toBe(16) // LINK_TARGET_MARGIN_PX in PdfViewer.tsx
  expect(page.url()).not.toContain('#')
})

test('the SyncTeX highlight fades out after a couple of seconds', async ({ page }) => {
  await openAppWithPdf(page)
  await page.getByTestId('file-tree').locator('[data-path="sections/intro.tex"]').click()
  await page.locator('.cm-content .cm-line').nth(1).click()
  await page.getByTestId('sync-forward').click()
  const box = page.getByTestId('sync-box')
  await expect(box).toHaveCount(1)
  const opacity = () => box.evaluate((el) => Number(getComputedStyle(el).opacity))
  expect(await opacity()).toBeGreaterThan(0.5)
  // Gone (fully transparent) within a few seconds, without any click.
  await expect.poll(opacity, { timeout: 5000 }).toBe(0)
})

test('Editor tab panes resize by dragging their dividers, survive a reload, reset on double-click', async ({ page }) => {
  await openAppWithPdf(page)
  const files = page.getByTestId('file-tree')
  const pdf = page.getByTestId('pdf-pane')
  const filesBefore = await width(files)
  const pdfBefore = await width(pdf)

  await dragBy(page, page.getByTestId('splitter-files'), 100)
  await dragBy(page, page.getByTestId('splitter-pdf'), -120)
  expect(Math.abs((await width(files)) - (filesBefore + 100))).toBeLessThan(3)
  expect(Math.abs((await width(pdf)) - (pdfBefore + 120))).toBeLessThan(3)

  // The sizes are remembered by this browser.
  const filesAfter = await width(files)
  const pdfAfter = await width(pdf)
  await page.reload()
  await expect(page.getByTestId('pdf-page-count')).toHaveText('2 pages')
  expect(Math.abs((await width(files)) - filesAfter)).toBeLessThan(2)
  expect(Math.abs((await width(pdf)) - pdfAfter)).toBeLessThan(2)

  // The keyboard moves a focused divider by 16px.
  await page.getByTestId('splitter-files').focus()
  await page.keyboard.press('ArrowLeft')
  expect(Math.abs((await width(files)) - (filesAfter - 16))).toBeLessThan(2)

  // Double-click restores the defaults.
  await page.getByTestId('splitter-files').dblclick()
  await page.getByTestId('splitter-pdf').dblclick()
  expect(Math.abs((await width(files)) - filesBefore)).toBeLessThan(2)
  expect(Math.abs((await width(pdf)) - pdfBefore)).toBeLessThan(2)

  // The findings column has its own divider. (At this window size the
  // editor has about 70px to spare with the column open.)
  await page.getByTestId('findings-toggle').click()
  const findings = page.getByTestId('findings-sidebar')
  const findingsBefore = await width(findings)
  await dragBy(page, page.getByTestId('splitter-findings'), -40)
  expect(Math.abs((await width(findings)) - (findingsBefore + 40))).toBeLessThan(3)
})

test('a divider stops before the editor gets narrower than about 280px', async ({ page }) => {
  await openAppWithPdf(page)
  await dragBy(page, page.getByTestId('splitter-pdf'), -2000)
  // EDITOR_MIN_PX in layout/useEditorPanes.ts, less a pixel per divider.
  const editor = page.locator('.cm-editor')
  expect(await width(editor)).toBeGreaterThanOrEqual(276)
  expect(await width(editor)).toBeLessThan(290)
})
