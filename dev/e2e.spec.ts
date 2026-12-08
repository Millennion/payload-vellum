/**
 * The editing flow in the dev app: a click on a text field puts the cursor in
 * the page, a click on anything else opens the field in Payload's form, and
 * focusing a field in the form outlines it on the page. One page, one
 * document: the tests run in order, and some type into the document. The last
 * ones open a second document, whose page has no `data-vellum`: the overlay
 * finds its blocks and fields by their content.
 */
import type { FrameLocator, Locator, Page } from '@playwright/test'

import { expect, test } from '@playwright/test'

import { devUser } from './helpers/credentials.js'

test.describe.configure({ mode: 'serial' })

let page: Page
let preview: FrameLocator
let docID: string
const errors: string[] = []

/** `name` of the focused form element, `contenteditable` for rich text, `IFRAME` for the page. */
const focused = () =>
  page.evaluate(() => {
    const element = document.activeElement
    if (element instanceof HTMLElement && element.isContentEditable) {
      return 'contenteditable'
    }
    return element?.getAttribute('name') ?? element?.tagName ?? null
  })

/** Where the focus is in the admin: in Vellum's popover, in the form, or the element's tag. */
const focusedIn = () =>
  page.evaluate(() => {
    const element = document.activeElement
    if (element?.closest('.vellum-popover')) {
      return 'popover'
    }
    return element?.closest('.collection-edit__main') ? 'form' : (element?.tagName ?? null)
  })

/** Vellum's popover with a field, over the live preview. */
const popover = () => page.locator('.vellum-popover')

/** The text the admin's cursor is in, its text node's or its input's, with `|` at the cursor. */
const cursorInAdmin = () =>
  page.evaluate(() => {
    const element = document.activeElement
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      const at = element.selectionStart ?? 0
      return `${element.value.slice(0, at)}|${element.value.slice(at)}`
    }
    const { anchorNode, anchorOffset } = window.getSelection()!
    return anchorNode instanceof Text
      ? `${anchorNode.data.slice(0, anchorOffset)}|${anchorNode.data.slice(anchorOffset)}`
      : null
  })

/** Where in an element of the page its `text`'s character at `index` starts: its left edge. */
const letterAt = (element: Locator, text: string, index: number) =>
  element.evaluate(
    (root, [text, index]) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.nodeValue!.indexOf(text)
        if (at >= 0) {
          const range = document.createRange()
          range.setStart(node, at + index)
          range.setEnd(node, at + index + 1)
          const letter = range.getBoundingClientRect()
          const box = root.getBoundingClientRect()
          return { x: letter.left - box.left + 1, y: letter.top - box.top + letter.height / 2 }
        }
      }
      throw new Error(`"${text}" isn't in the element`)
    },
    [text, index] as const,
  )

/** Clicks an element of the page on a letter: the left of the character at `index` of `text`. */
const clickLetter = async (element: Locator, text: string, index: number) => {
  await element.scrollIntoViewIfNeeded()
  await element.click({ position: await letterAt(element, text, index) })
}

/** Drags across an element of the page, from one letter to the start of another. */
const dragAcross = async (element: Locator, from: [string, number], to: [string, number]) => {
  await element.scrollIntoViewIfNeeded()
  const box = (await element.boundingBox())!
  const start = await letterAt(element, ...from)
  const end = await letterAt(element, ...to)
  await page.mouse.move(box.x + start.x, box.y + start.y)
  await page.mouse.down()
  await page.mouse.move(box.x + end.x, box.y + end.y, { steps: 8 })
  await page.mouse.up()
}

/** The text selected in the admin: in the focused input, or in the page's selection. */
const selectedInAdmin = () =>
  page.evaluate(() => {
    const element = document.activeElement
    return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
      ? element.value.slice(element.selectionStart ?? 0, element.selectionEnd ?? 0)
      : window.getSelection()!.toString()
  })

/** The text being typed into on the page, with `|` at the caret, or what is selected in it. */
const caretOnPage = () =>
  preview.locator('body').evaluate(() => {
    const selection = window.getSelection()!
    if (!selection.isCollapsed) {
      return `[${selection.toString()}]`
    }
    const text = selection.anchorNode?.textContent ?? ''
    return `${text.slice(0, selection.anchorOffset)}|${text.slice(selection.anchorOffset)}`
  })

/** Puts the caret at the end of the focused editable element (Lexical reads it from the DOM). */
const caretToEndInAdmin = () =>
  page.evaluate(() => {
    const selection = window.getSelection()!
    selection.selectAllChildren(document.activeElement!)
    selection.collapseToEnd()
  })

/** Path of the element being typed into on the page, or null. */
const typingOnPage = () =>
  preview.locator('body').evaluate(() => {
    const element = document.activeElement
    const marked =
      element instanceof HTMLElement && element.isContentEditable
        ? element.closest('[data-vellum],[data-vellum-match]')
        : null
    return marked?.getAttribute('data-vellum') ?? marked?.getAttribute('data-vellum-match') ?? null
  })

/** Puts the caret at the end of the text being typed into on the page. */
const caretToEnd = () =>
  preview.locator('body').evaluate(() => {
    const element = document.activeElement!
    window.getSelection()!.selectAllChildren(element)
    window.getSelection()!.collapseToEnd()
  })

/** The label on the outline around the selected element, or null without one. */
const outlined = () =>
  preview.locator('vellum-overlay').evaluate((host) => {
    const box = host.shadowRoot!.querySelector<HTMLElement>('.selected')!
    return box.hidden ? null : box.textContent!.trim()
  })

/** How the outline around the selected element is marked: an error, a lock. */
const outlineMarks = () =>
  preview.locator('vellum-overlay').evaluate((host) => {
    const box = host.shadowRoot!.querySelector<HTMLElement>('.selected')!
    return {
      invalid: box.classList.contains('invalid'),
      locked: box.classList.contains('locked') && box.querySelector('svg') !== null,
    }
  })

/** Paths of the page's elements outlined for validation errors. */
const errorOutlines = () =>
  preview.locator('vellum-overlay').evaluate((host) => {
    const boxes = Array.from(host.shadowRoot!.querySelectorAll<HTMLElement>('.error'))
    return boxes.filter((box) => !box.hidden).length
  })

/** A value of the latest draft, as saved. */
const saved = async (path: string) => {
  const response = await page.request.get(`/api/pages/${docID}?draft=true&depth=0`)
  let value: unknown = await response.json()
  for (const step of path.split('.')) {
    value = (value as Record<string, unknown> | undefined)?.[step]
  }
  return value
}

const onPage = (path: string) => preview.locator(`[data-vellum="${path}"]`)

const form = () => page.locator('.collection-edit__main .document-fields')

const inForm = (path: string) => form().locator(`[name="${path}"]`)

/**
 * Holds back the page's refreshes (Next.js RSC requests) for a few seconds, so
 * only instant patches can change the page meanwhile. Returns the release.
 */
const holdRefreshes = async () => {
  const pattern = '**/preview/pages/**'
  await page.route(pattern, async (route) => {
    if (route.request().headers().rsc === '1') {
      await new Promise((resolve) => setTimeout(resolve, 3000))
    }
    await route.continue().catch(() => {})
  })
  return () => page.unroute(pattern)
}

/** Types at the end of a field in the form. */
const typeInForm = async (path: string, text: string) => {
  const input = inForm(path)
  await input.click()
  await input.evaluate((element: HTMLInputElement) =>
    element.setSelectionRange(element.value.length, element.value.length),
  )
  await input.pressSequentially(text)
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
  page.on('pageerror', (error) => {
    const where = error.stack?.split('\n')[1]?.trim()
    errors.push(`pageerror: ${error.message} ${where} (in "${test.info().title}")`)
  })
  page.on('console', (message) => {
    // Publishing with a validation error fails on purpose, and Chrome logs the 400.
    const failedPublish =
      message.text().includes('status of 400') && message.location().url.includes('/api/pages/')
    if (message.type() === 'error' && !failedPublish) {
      errors.push(`console: ${message.text().slice(0, 300)} (${message.location().url})`)
    }
  })

  await page.goto('/admin/login')
  await page.fill('#field-email', devUser.email)
  await page.fill('#field-password', devUser.password)
  await page.click('.form-submit button')
  await page.waitForURL((url) => !url.pathname.includes('/login'))

  await openPage('vellum-dev-page')
})

/** Opens the seeded page with this slug in the admin, with its live preview. */
const openPage = async (slug: string) => {
  const response = await page.request.get(
    `/api/pages?limit=1&draft=true&where[slug][equals]=${slug}`,
  )
  const { docs } = (await response.json()) as { docs: { id: string }[] }
  docID = docs[0].id
  await page.goto(`/admin/collections/pages/${docID}`)
  await page.waitForSelector('.live-preview-toggler')
  if (!(await page.locator('.live-preview-toggler--active').count())) {
    await page.click('.live-preview-toggler')
  }
  preview = page.frameLocator('#live-preview-iframe')
  await preview.locator('vellum-overlay').waitFor({ state: 'attached', timeout: 60_000 })
}

test.afterAll(async () => {
  await page.close()
})

test('a click on a text field puts the cursor in the page and shows the field in the form', async () => {
  // Start on the SEO tab: the field sits in the Content tab, in a collapsed row.
  await page.locator('.collection-edit__main .tabs-field__tab-button').nth(1).click()
  const title = onPage('layout.2.items.1.title')
  await title.scrollIntoViewIfNeeded()
  const scrollBefore = await preview.locator('body').evaluate(() => window.scrollY)
  // React updates this very text node: typing must hand it back.
  await title.evaluate((element) => {
    ;(window as { reactNode?: ChildNode | null }).reactNode = element.firstChild
  })

  await title.click()

  await expect.poll(typingOnPage).toBe('layout.2.items.1.title')
  await expect(inForm('layout.2.items.1.title')).toBeVisible()
  await expect.poll(outlined).toBe('Card › Item 02 › Title')
  expect(await outlineMarks()).toEqual({ invalid: false, locked: false })
  expect(await preview.locator('body').evaluate(() => window.scrollY)).toBe(scrollBefore)
})

/** How far the overlay's box stands off the element at `path`: left, top, right, bottom. */
const standOff = (selector: string, path: string) =>
  preview.locator('vellum-overlay').evaluate(
    (host, [selector, path]) => {
      const box = host.shadowRoot!.querySelector<HTMLElement>(selector)!.getBoundingClientRect()
      const element = document.querySelector(`[data-vellum="${path}"]`)!.getBoundingClientRect()
      return [
        element.left - box.left,
        element.top - box.top,
        box.right - element.right,
        box.bottom - element.bottom,
      ].map(Math.round)
    },
    [selector, path] as const,
  )

test("text is outlined off its letters, rows and images where they end, as the plugin's appearance says", async () => {
  // The dev app's plugin sets `offset.text` to 5; `offset.other` stays 0.
  // The first test left a card's title selected: its row has an outline of its own.
  await expect.poll(() => standOff('.selected', 'layout.2.items.1.title')).toEqual([5, 5, 5, 5])
  expect(await standOff('.row', 'layout.2.items.1')).toEqual([0, 0, 0, 0])

  await onPage('layout.0.image').hover()
  await expect.poll(() => standOff('.hover', 'layout.0.image')).toEqual([0, 0, 0, 0])
  // A related document's name is text.
  await onPage('layout.0.author').hover()
  await expect.poll(() => standOff('.hover', 'layout.0.author')).toEqual([5, 5, 5, 5])

  // The row's outline is dashed like the hover outline; the colours came from the admin.
  const looks = await preview.locator('vellum-overlay').evaluate((host) => {
    const border = (selector: string) =>
      getComputedStyle(host.shadowRoot!.querySelector(selector)!).borderTopStyle
    return { color: host.style.getPropertyValue('--vellum-color'), hover: border('.hover'), row: border('.row') }
  })
  expect(looks).toEqual({ color: '#2f6fed', hover: 'dashed', row: 'dashed' })
})

let typed = ''

test('typing on the page goes into the form and is saved once', async () => {
  const title = onPage('layout.2.items.1.title')
  const before = await title.innerText()
  typed = `${before} typed${Date.now() % 100000}`

  // Clearing the text drops the text node React rendered: typing must give it back.
  await caretToEnd()
  for (let index = 0; index < before.length; index++) {
    await page.keyboard.press('Backspace')
  }
  await page.keyboard.type(typed)

  await expect(inForm('layout.2.items.1.title')).toHaveValue(typed)
  await page.keyboard.press('Escape')
  await expect.poll(typingOnPage).toBeNull()
  expect(
    await title.evaluate(
      (element) =>
        element.childNodes.length === 1 &&
        element.firstChild === (window as { reactNode?: ChildNode | null }).reactNode,
    ),
  ).toBe(true)
  await expect.poll(() => saved('layout.2.items.1.title')).toBe(typed)
  // After the refresh, the server's text shows, once.
  await page.waitForTimeout(800)
  await expect(title).toHaveText(typed)
})

test('typing in the form still updates that text on the page', async () => {
  await typeInForm('layout.2.items.1.title', ' again')

  await expect(onPage('layout.2.items.1.title')).toHaveText(`${typed} again`, { timeout: 10_000 })
})

test('typing in the form shows on the page at once, before the refresh', async () => {
  const title = onPage('title')
  const before = await inForm('title').inputValue()
  const release = await holdRefreshes()

  await typeInForm('title', ' now')

  await expect(title).toHaveText(`${before} now`, { timeout: 1500 })
  // A refresh rendering an older save writes the old text; the newer one comes back.
  await title.evaluate((element, old) => {
    element.firstChild!.nodeValue = old
  }, before)
  await expect(title).toHaveText(`${before} now`, { timeout: 500 })
  await release()
  await expect.poll(() => saved('title')).toBe(`${before} now`)
  await page.waitForTimeout(800)
  await expect(title).toHaveText(`${before} now`)
})

test('text the page decorates is typed on the page, inside a collapsed collapsible', async () => {
  // The page shows "Start editing →": the value is a text node of its own.
  const cta = onPage('layout.0.ctaLabel')
  await cta.click()

  await expect.poll(typingOnPage).toBe('layout.0.ctaLabel')
  await expect(inForm('layout.0.ctaLabel')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect.poll(typingOnPage).toBeNull()
})

test('typing in the form shows in decorated text at once', async () => {
  const cta = onPage('layout.0.ctaLabel')
  const before = await inForm('layout.0.ctaLabel').inputValue()
  const release = await holdRefreshes()

  await typeInForm('layout.0.ctaLabel', ' now')

  await expect(cta).toHaveText(`${before} now →`, { timeout: 1500 })
  await release()
  await expect.poll(() => saved('layout.0.ctaLabel')).toBe(`${before} now`)
  await page.waitForTimeout(800)
  await expect(cta).toHaveText(`${before} now →`)
})

test('a textarea takes line breaks; in a text field Enter ends typing', async () => {
  // The click also opens the collapsed hero row in the form.
  await onPage('layout.0.intro').click()
  await expect.poll(typingOnPage).toBe('layout.0.intro')
  const before = await inForm('layout.0.intro').inputValue()
  await caretToEnd()
  await page.keyboard.press('Enter')
  await page.keyboard.type('Second line')
  await expect(inForm('layout.0.intro')).toHaveValue(`${before}\nSecond line`)

  await onPage('layout.0.heading').click()
  await expect.poll(typingOnPage).toBe('layout.0.heading')
  const heading = await inForm('layout.0.heading').inputValue()
  await page.keyboard.press('Enter')
  await expect.poll(typingOnPage).toBeNull()
  await expect(inForm('layout.0.heading')).toHaveValue(heading)
})

test('a field the editor may not update opens read-only in a popover', async () => {
  const slug = onPage('slug')
  const before = await slug.innerText()

  await slug.click()
  await page.keyboard.type('x')

  await expect(popover().locator('input[name="slug"]')).not.toBeEditable()
  await expect(inForm('slug')).toBeVisible()
  expect(await typingOnPage()).toBeNull()
  await expect(slug).toHaveText(before)
  await expect(inForm('slug')).toHaveValue(before)
  // The outline says why: the field is locked.
  await expect.poll(outlineMarks).toEqual({ invalid: false, locked: true })
  await expect.poll(focusedIn).toBe('popover')
  await page.keyboard.press('Escape')
  await expect(popover()).toBeHidden()
})

test('a word double-clicked on the page stays selected while it is typed over', async () => {
  const heading = onPage('layout.0.heading')
  await heading.scrollIntoViewIfNeeded()
  await heading.dblclick({ position: await letterAt(heading, 'page', 1) })

  await expect.poll(typingOnPage).toBe('layout.0.heading')
  await expect.poll(caretOnPage).toBe('[page]')
  await page.keyboard.press('Escape')
  await expect.poll(typingOnPage).toBeNull()
})

test('a click on rich text opens Lexical in a popover next to it, with the cursor at the letter clicked', async () => {
  const richText = onPage('layout.1.richText')
  await clickLetter(richText, 'Lexical converter', 3)

  await expect(popover()).toBeVisible()
  // The popover holds the cursor until Lexical has rendered, then Lexical takes it.
  await expect.poll(focusedIn).toBe('popover')
  await expect.poll(focused).toBe('contenteditable')
  await expect.poll(cursorInAdmin).toBe('Rich text renders with Payload’s Lex|ical converter.')
  // Lexical takes it: typing goes there.
  const inFormCopy = form().locator('[data-field-path="layout.1.richText"]')
  await page.keyboard.type('X')
  await expect(inFormCopy).toContainText('LexXical converter')
  await page.keyboard.press('Backspace')
  await expect(inFormCopy).toContainText('Lexical converter')
  // Another click, here at a word's start. The popover lies over most of the
  // rich text: it closes first (Lexical takes the first Escape).
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(popover()).toBeHidden()
  await clickLetter(richText, 'renders', 0)
  await expect.poll(cursorInAdmin).toBe('Rich text |renders with Payload’s Lexical converter.')
  expect(await focused()).toBe('contenteditable')
  // The form shows the field too.
  await expect(form().locator('[data-field-path="layout.1.richText"]')).toBeVisible()
  // Taller than the room above or below it: the popover stays within the preview.
  const frame = (await page.locator('#live-preview-iframe').boundingBox())!
  const box = (await popover().boundingBox())!
  expect(box.y >= frame.y && box.y + box.height <= frame.y + frame.height).toBe(true)
})

test('rich text typed in the popover goes into the form and onto the page', async () => {
  const word = `popover${Date.now() % 100000}`
  await caretToEndInAdmin()
  await page.keyboard.type(` ${word}`)

  await expect(form().locator('[data-field-path="layout.1.richText"]')).toContainText(word)
  await expect(onPage('layout.1.richText')).toContainText(word, { timeout: 10_000 })
  // As in Payload's drawers: Lexical takes the first Escape, the second closes.
  await page.keyboard.press('Escape')
  await expect(popover()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(popover()).toBeHidden()
})

test('text selected in rich text on the page is selected in the popover', async () => {
  const richText = onPage('layout.1.richText')
  const inFormCopy = form().locator('[data-field-path="layout.1.richText"]')
  // A double-clicked word.
  await richText.scrollIntoViewIfNeeded()
  await richText.dblclick({ position: await letterAt(richText, 'converter', 3) })
  await expect(popover()).toBeVisible()
  await expect.poll(selectedInAdmin).toBe('converter')
  // Lexical takes it: typing replaces it.
  await page.keyboard.type('renderer')
  await expect(inFormCopy).toContainText('Lexical renderer.')
  for (let step = 0; step < 'renderer'.length; step++) {
    await page.keyboard.press('Shift+ArrowLeft')
  }
  await page.keyboard.type('converter')
  await expect(inFormCopy).toContainText('Lexical converter.')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(popover()).toBeHidden()

  // A range dragged across words.
  await dragAcross(richText, ['renders', 0], ['Lexical', 0])
  await expect(popover()).toBeVisible()
  // Spaces don't count: the selection ends with its last letter.
  await expect.poll(selectedInAdmin).toBe('renders with Payload’s')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(popover()).toBeHidden()
})

test('a block and an image inside rich text are edited in the popover too', async () => {
  // A click on the block's text puts the cursor into its field, at the letter clicked.
  await clickLetter(preview.locator('aside'), 'block inside', 2)
  await expect(popover()).toBeVisible()
  await expect.poll(cursorInAdmin).toBe('A bl|ock inside rich text.')
  expect(await focused()).toBe('text')

  // Lexical keeps the block's fields in the rich text's value: the form's
  // copy of the editor shows the edit, and the page renders it.
  const word = `callout${Date.now() % 100000}`
  const text = popover().locator('input[name="text"]')
  await text.click()
  await text.press('End')
  await text.pressSequentially(` ${word}`)
  await expect(form().locator('[data-field-path="layout.1.richText"] input[name="text"]')).toHaveValue(
    new RegExp(word),
  )
  await expect(preview.locator('aside')).toContainText(word, { timeout: 10_000 })

  // Lexical's image: its buttons show while the pointer is over it, and its
  // list drawer opens above the popover.
  const image = onPage('layout.1.richText').locator('img')
  const other = (await image.getAttribute('src'))?.includes('sunrise') ? 'lagoon' : 'sunrise'
  await popover().locator('.LexicalEditorTheme__upload').hover()
  await popover().locator('.LexicalEditorTheme__upload__swap-drawer-toggler').click()
  const drawer = page.locator('.list-drawer')
  await expect(drawer).toBeVisible()
  await drawer.getByText(new RegExp(`^${other}`)).click()
  await expect(drawer).toBeHidden()
  await expect(image).toHaveAttribute('src', new RegExp(other), { timeout: 10_000 })
  await popover().getByRole('button', { name: 'Close' }).click()
  await expect(popover()).toBeHidden()
})

test('a click on a block shows its row', async () => {
  await onPage('layout.0').click({ position: { x: 4, y: 4 } })

  await expect(page.locator('#layout-row-0')).toBeInViewport()
  await expect.poll(outlined).toBe('Hero')
})

test('a title with a badge is typed on the page; the badge stays', async () => {
  const title = onPage('layout.2.items.0.title')
  const before = await inForm('layout.2.items.0.title').inputValue()
  // React updates the title's text node and renders the badge beside it.
  await title.evaluate((element) => {
    ;(window as { reactNode?: ChildNode | null }).reactNode = element.firstChild
  })

  // At its start: the badge follows the title, wherever the title ends.
  await title.click({ position: { x: 8, y: 8 } })
  await expect.poll(typingOnPage).toBe('layout.2.items.0.title')
  await caretToEnd()
  await page.keyboard.type('!')

  await expect(inForm('layout.2.items.0.title')).toHaveValue(`${before}!`)
  await expect(title).toHaveText(`${before}! ☀`)
  await page.keyboard.press('Escape')
  await expect.poll(typingOnPage).toBeNull()
  expect(
    await title.evaluate((element) => ({
      badge: element.lastElementChild?.textContent,
      reactNode: element.firstChild === (window as { reactNode?: ChildNode | null }).reactNode,
      wrapper: element.querySelector('vellum-text') !== null,
    })),
  ).toEqual({ badge: ' ☀', reactNode: true, wrapper: false })
  await expect.poll(() => saved('layout.2.items.0.title')).toBe(`${before}!`)
  await page.waitForTimeout(800)
  await expect(title).toHaveText(`${before}! ☀`)
})

test('a select opens in a popover: its menu takes Escape first, a click in the form closes it', async () => {
  const badge = onPage('layout.2.items.0.tone')
  await badge.click()

  const control = popover().locator('.rs__control')
  await expect(control).toBeVisible()
  expect(await typingOnPage()).toBeNull()
  await control.click()
  await expect(page.locator('.rs__option').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.rs__option')).toHaveCount(0)
  await expect(popover()).toBeVisible()

  await control.click()
  await page.locator('.rs__option', { hasText: 'dark' }).click()
  await expect.poll(() => saved('layout.2.items.0.tone')).toBe('dark')
  // The page drops the badge for a dark card; the popover stays where it was.
  await expect(badge).toHaveCount(0, { timeout: 10_000 })
  await expect(popover()).toBeVisible()

  await form().click({ position: { x: 2, y: 2 } })
  await expect(popover()).toBeHidden()
  // Back to light, in the form.
  await form().locator('#field-layout__2__items__0__tone .rs__control').click()
  await page.locator('.rs__option', { hasText: 'light' }).click()
  await expect(badge).toBeVisible({ timeout: 10_000 })
})

test('an image opens in a popover; its drawer opens above it and takes its own Escape', async () => {
  const image = onPage('layout.0.image')
  const other = (await image.getAttribute('src'))?.includes('sunrise') ? 'lagoon' : 'sunrise'
  await image.click()
  await expect(popover().getByRole('button', { name: 'Remove' })).toBeVisible()

  await popover().getByRole('button', { name: 'Remove' }).click()
  // Payload's autosaves run side by side: one at a time, as an editor would.
  await expect.poll(() => saved('layout.0.image')).toBeNull()
  await popover().getByRole('button', { name: 'Choose from existing' }).click()
  const drawer = page.locator('.list-drawer')
  await expect(drawer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await expect(popover()).toBeVisible()

  await popover().getByRole('button', { name: 'Choose from existing' }).click()
  await drawer.getByText(new RegExp(`^${other}`)).click()
  await expect(drawer).toBeHidden()
  await expect(popover().getByText(new RegExp(`^${other}`))).toBeVisible()
  await expect(image).toHaveAttribute('src', new RegExp(other), { timeout: 10_000 })
  await popover().getByRole('button', { name: 'Close' }).click()
  await expect(popover()).toBeHidden()
})

test('a relationship opens in a popover, with its options from the server', async () => {
  const author = onPage('layout.0.author')
  const other = (await author.innerText()) === 'Ada Lovelace' ? 'Grace Hopper' : 'Ada Lovelace'
  await author.click()

  await popover().locator('.rs__control').click()
  await page.locator('.rs__option', { hasText: other }).click()
  await expect(author).toHaveText(other, { timeout: 10_000 })
  await popover().getByRole('button', { name: 'Close' }).click()
  await expect(popover()).toBeHidden()
})

test('a date opens in a popover next to it; its calendar hangs out of it and takes Escape first', async () => {
  const date = onPage('layout.0.publishedOn')
  const day = (await date.innerText()).startsWith('15 ') ? 14 : 15
  await date.click()

  const input = popover().locator('input')
  await expect(input).toBeFocused()
  // Next to the element: below it, or above it when there is no room.
  const element = (await date.boundingBox())!
  const box = (await popover().boundingBox())!
  expect(box.y >= element.y + element.height - 1 || box.y + box.height <= element.y + 1).toBe(true)

  await input.click()
  const calendar = page.locator('.react-datepicker')
  await expect(calendar).toBeVisible()
  const hanging = (await calendar.boundingBox())!
  expect(hanging.y + hanging.height).toBeGreaterThan(box.y + box.height)
  await calendar.locator(`.react-datepicker__day--0${day}:not(.react-datepicker__day--outside-month)`).click()
  await expect(date).toHaveText(new RegExp(`^${day} December 2026$`), { timeout: 10_000 })

  await input.click()
  await expect(calendar).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(calendar).toBeHidden()
  await expect(popover()).toBeVisible()
})

test('the popover follows its element when the page moves', async () => {
  const before = (await popover().boundingBox())!.y
  const moved = await onPage('layout.0.publishedOn').evaluate((element) => {
    const top = element.getBoundingClientRect().top
    document.querySelector('main')!.style.paddingTop = '92px'
    window.dispatchEvent(new Event('resize'))
    return element.getBoundingClientRect().top - top
  })

  await expect.poll(async () => Math.round((await popover().boundingBox())!.y - before)).not.toBe(0)
  const frame = (await page.locator('#live-preview-iframe').boundingBox())!
  const scale =
    frame.width / (await page.locator('#live-preview-iframe').evaluate((iframe) => (iframe as HTMLElement).offsetWidth))
  expect(Math.abs((await popover().boundingBox())!.y - before - moved * scale)).toBeLessThan(2)

  await onPage('layout.0.publishedOn').evaluate(() => {
    document.querySelector('main')!.style.paddingTop = ''
    window.dispatchEvent(new Event('resize'))
  })
  await page.keyboard.press('Escape')
  await expect(popover()).toBeHidden()
})

test('a field in a named tab inside a block, and back to the other tab', async () => {
  await onPage('layout.2.footer.note').click()
  await expect.poll(typingOnPage).toBe('layout.2.footer.note')
  await expect(inForm('layout.2.footer.note')).toBeVisible()

  await onPage('layout.2.items.1.title').click()
  await expect.poll(typingOnPage).toBe('layout.2.items.1.title')
  await expect(inForm('layout.2.items.1.title')).toBeVisible()
})

test('focusing a field in the form outlines it on the page', async () => {
  await page.locator('#layout-row-1 [data-lexical-editor="true"]').first().focus()

  await expect.poll(outlined).toBe('Content › Rich Text')
})

test('the cursor put into the form right after a click on the page stays in the form', async () => {
  // Typing on the page starts once the form shows the field, a few frames
  // after the click: by then the editor is typing in the form.
  await onPage('layout.0.intro').click()
  await inForm('layout.2.heading').focus()

  await page.waitForTimeout(500)
  expect(await focusedIn()).toBe('form')
  expect(await typingOnPage()).toBeNull()
})

test('scrolling the form scrolls the page along', async () => {
  const pageScroll = () => preview.locator('body').evaluate(() => Math.round(window.scrollY))
  await preview.locator('body').evaluate(() => window.scrollTo(0, 0))
  // Scrolling the editor didn't do leaves the page where it is.
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(200)
  expect(await pageScroll()).toBe(0)

  // The wheel over the form, until the rich text's top passes a third of the
  // way down. (The page ends too soon to show the last block that far down.)
  const richText = form().locator('[data-field-path="layout.1.richText"]')
  const third = page.viewportSize()!.height / 3
  await page.mouse.move(550, 600)
  for (let step = 0; step < 40 && (await richText.boundingBox())!.y > third - 60; step++) {
    await page.mouse.wheel(0, 120)
    await page.waitForTimeout(30)
  }

  // The page shows the rich text a third of the way down too.
  await expect
    .poll(() =>
      onPage('layout.1.richText').evaluate((element) => {
        const { bottom, top } = element.getBoundingClientRect()
        const line = window.innerHeight / 3
        return top <= line && bottom >= line
      }),
    )
    .toBe(true)
  expect(await pageScroll()).toBeGreaterThan(0)
})

test('validation errors show on the page once the form is submitted', async () => {
  const heading = inForm('layout.0.heading')
  await onPage('layout.0.heading').click()
  await expect.poll(typingOnPage).toBe('layout.0.heading')
  await page.keyboard.press('Escape')
  const before = await heading.inputValue()
  await heading.fill('')
  expect(await errorOutlines()).toBe(0)
  // Publishing while the autosave runs would drop the publish's errors.
  await expect.poll(() => saved('layout.0.heading')).toBe('')

  // A required field left empty: publishing fails.
  await page.click('#action-save')

  await expect.poll(errorOutlines).toBe(1)
  // Payload's error toast would cover the preview's corner for later tests.
  await page.locator('.payload-toast-item .payload-toast-close-button').first().click()
  await expect(page.locator('.payload-toast-item')).toHaveCount(0)
  await heading.focus()
  await expect.poll(outlined).toMatch(/^Hero › Heading · ./)
  expect(await outlineMarks()).toEqual({ invalid: true, locked: false })

  await heading.fill(before)
  await expect.poll(errorOutlines).toBe(0)
  await expect.poll(outlined).toBe('Hero › Heading')
  await expect.poll(() => saved('layout.0.heading')).toBe(before)
  // Emptied and filled again: the empty text written in between doesn't come back.
  await expect(onPage('layout.0.heading')).toHaveText(before, { timeout: 10_000 })
  await page.waitForTimeout(800)
  await expect(onPage('layout.0.heading')).toHaveText(before)
})

/** A button of the row toolbar on the page, by its action. */
const rowButton = (action: string) => preview.locator(`.toolbar button[data-action="${action}"]`)

/** Whether the page's overlay shows the row toolbar, and a row outline apart from the selection. */
const toolbarShows = () =>
  preview.locator('vellum-overlay').evaluate((host) => ({
    rowOutline: !host.shadowRoot!.querySelector<HTMLElement>('.row')!.hidden,
    toolbar: !host.shadowRoot!.querySelector<HTMLElement>('.toolbar')!.hidden,
  }))

/** The page's blocks in order: each one's heading, or `rich text`. */
const blocksOnPage = () =>
  preview
    .locator('section[data-vellum]')
    .evaluateAll((sections) =>
      sections.map((section) => section.querySelector('h2')?.textContent ?? 'rich text'),
    )

/** The saved draft's block types, in order. */
const savedBlocks = async () =>
  ((await saved('layout')) as { blockType: string }[]).map((block) => block.blockType)

/** The titles of the cards on the page, in order. */
const cardsOnPage = () =>
  preview
    .locator('li[data-vellum]')
    .evaluateAll((cards) => cards.map((card) => card.querySelector('h3')!.firstChild!.textContent))

test('a block moves down and back up from its toolbar on the page', async () => {
  const [hero, content, cards] = await blocksOnPage()
  await onPage('layout.0').click({ position: { x: 4, y: 4 } })
  await expect.poll(outlined).toBe('Hero')
  await expect(rowButton('moveUp')).toBeDisabled()
  expect(await rowButton('moveUp').getAttribute('aria-label')).toBe('Move Up')

  const release = await holdRefreshes()
  await rowButton('moveDown').click()

  await expect.poll(savedBlocks).toEqual(['content', 'hero', 'cards'])
  // Until the page refreshes, its paths name other blocks than the form's: clicks wait.
  expect(await blocksOnPage()).toEqual([hero, content, cards])
  await onPage('layout.2').click({ position: { x: 4, y: 4 } })
  expect(await outlined()).toBeNull()
  await release()
  await expect.poll(blocksOnPage).toEqual([content, hero, cards])
  // The selection follows the block to its new place, and the form shows it there.
  await expect.poll(outlined).toBe('Hero')
  await expect(page.locator('#layout-row-1 .blocks-field__block-pill')).toHaveText(/Hero/)
  await expect(rowButton('moveUp')).toBeEnabled()

  await rowButton('moveUp').click()

  await expect.poll(blocksOnPage).toEqual([hero, content, cards])
  await expect.poll(savedBlocks).toEqual(['hero', 'content', 'cards'])
  await expect.poll(outlined).toBe('Hero')
})

test('a card is duplicated and removed from the toolbar of the row around its title', async () => {
  const cards = await cardsOnPage()
  await onPage('layout.2.items.0.title').click({ position: { x: 8, y: 8 } })
  await expect.poll(typingOnPage).toBe('layout.2.items.0.title')
  // The card's outline and toolbar, apart from the title's.
  await expect.poll(toolbarShows).toEqual({ rowOutline: true, toolbar: true })

  await rowButton('duplicate').click()

  await expect.poll(cardsOnPage).toEqual([cards[0], cards[0], cards[1]])
  await expect.poll(() => saved('layout.2.items.length')).toBe(3)
  // The copy is selected now: the card itself, so no second outline.
  await expect.poll(outlined).toBe('Card › Item 02')
  await expect.poll(toolbarShows).toEqual({ rowOutline: false, toolbar: true })

  await rowButton('remove').click()

  await expect.poll(cardsOnPage).toEqual(cards)
  await expect.poll(() => saved('layout.2.items.length')).toBe(2)
  await expect.poll(outlined).toBeNull()
  await expect.poll(toolbarShows).toEqual({ rowOutline: false, toolbar: false })
})

/** The row toolbar's grip, that drags the row. */
const grip = () => preview.locator('.toolbar .grip')

/** Where an element of the page shows now, shifted by a drag or not: its top in the page's view. */
const topOnPage = (path: string) =>
  onPage(path).evaluate((element) => Math.round(element.getBoundingClientRect().top))

/** How many of the page's marked elements a drag left shifted. */
const shiftedOnPage = () =>
  preview
    .locator('body')
    .evaluate(
      () =>
        Array.from(document.querySelectorAll<HTMLElement>('[data-vellum]')).filter(
          (element) => element.style.translate,
        ).length,
    )

/**
 * Takes the row toolbar's grip and drags it to a point of an element on the
 * page, `x` across and `y` down it as fractions of its size; drops it there
 * unless told not to.
 */
const dragGripTo = async (target: Locator, x: number, y: number, { drop = true } = {}) => {
  await grip().hover()
  await page.mouse.down()
  const box = (await target.boundingBox())!
  await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 8 })
  if (drop) {
    await page.mouse.up()
  }
}

test('a block is dragged by its grip to another place on the page, and back', async () => {
  const [hero, content, cards] = await blocksOnPage()
  await preview.locator('body').evaluate(() => window.scrollTo(0, 0))
  await onPage('layout.1').click({ position: { x: 4, y: 4 } })
  await expect.poll(outlined).toBe('Content')
  expect(await grip().getAttribute('title')).toBe('Drag to move')

  // Dragged over the hero, the content block takes its place and the hero
  // makes room below. Escape puts them back without moving anything.
  const heroTop = await topOnPage('layout.0')
  await dragGripTo(onPage('layout.0'), 0.5, 0.2, { drop: false })
  await expect.poll(() => topOnPage('layout.0')).toBeGreaterThan(heroTop + 50)
  await page.keyboard.press('Escape')
  await expect.poll(() => topOnPage('layout.0')).toBe(heroTop)
  await page.mouse.up()
  await page.waitForTimeout(500)
  expect(await savedBlocks()).toEqual(['hero', 'content', 'cards'])
  expect(await shiftedOnPage()).toBe(0)

  // In front of the hero: the upper half of it.
  await dragGripTo(onPage('layout.0'), 0.5, 0.2)

  await expect.poll(savedBlocks).toEqual(['content', 'hero', 'cards'])
  await expect.poll(blocksOnPage).toEqual([content, hero, cards])
  await expect.poll(outlined).toBe('Content')
  await expect(page.locator('#layout-row-0 .blocks-field__block-pill')).toHaveText(/Content/)
  // The refreshed page lays the blocks out itself.
  expect(await shiftedOnPage()).toBe(0)

  await onPage('layout.1').click({ position: { x: 4, y: 4 } })
  await expect.poll(outlined).toBe('Hero')
  await dragGripTo(onPage('layout.0'), 0.5, 0.2)

  await expect.poll(savedBlocks).toEqual(['hero', 'content', 'cards'])
  await expect.poll(blocksOnPage).toEqual([hero, content, cards])
  await expect.poll(outlined).toBe('Hero')
})

test('near the edges of the view the page scrolls along with a dragged block', async () => {
  const [hero, content, cards] = await blocksOnPage()
  const pageScroll = () => preview.locator('body').evaluate(() => Math.round(window.scrollY))
  // The whole preview in view.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await preview.locator('body').evaluate(() => window.scrollTo(0, 0))
  const frame = (await page.locator('#live-preview-iframe').boundingBox())!
  await onPage('layout.0').click({ position: { x: 4, y: 4 } })
  await expect.poll(outlined).toBe('Hero')

  // Down to the bottom edge, and dropped there once the page has scrolled to
  // its end: after the cards.
  await grip().hover()
  await page.mouse.down()
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height - 10, { steps: 8 })
  const end = await preview
    .locator('body')
    .evaluate(() => document.documentElement.scrollHeight - window.innerHeight)
  await expect.poll(pageScroll).toBeGreaterThanOrEqual(end - 1)
  await page.mouse.up()

  await expect.poll(savedBlocks).toEqual(['content', 'cards', 'hero'])
  await expect.poll(blocksOnPage).toEqual([content, cards, hero])
  await expect.poll(outlined).toBe('Hero')

  // Up to the top edge, and dropped there: in front of the content block.
  await grip().hover()
  await page.mouse.down()
  await page.mouse.move(frame.x + frame.width / 2, frame.y + 10, { steps: 8 })
  await expect.poll(pageScroll).toBe(0)
  await page.mouse.up()

  await expect.poll(savedBlocks).toEqual(['hero', 'content', 'cards'])
  await expect.poll(blocksOnPage).toEqual([hero, content, cards])
})

test('cards side by side are dragged across', async () => {
  const [first, second] = await cardsOnPage()
  await onPage('layout.2.items.1').scrollIntoViewIfNeeded()
  await onPage('layout.2.items.0').click({ position: { x: 4, y: 4 } })
  await expect.poll(outlined).toBe('Card › Item 01')

  // After the second card: its right half.
  await dragGripTo(onPage('layout.2.items.1'), 0.8, 0.5)

  await expect.poll(cardsOnPage).toEqual([second, first])
  await expect.poll(() => saved('layout.2.items.1.title')).toBe(first)
  await expect.poll(outlined).toBe('Card › Item 02')

  await dragGripTo(onPage('layout.2.items.0'), 0.2, 0.5)

  await expect.poll(cardsOnPage).toEqual([first, second])
  await expect.poll(() => saved('layout.2.items.0.title')).toBe(first)
  expect(await shiftedOnPage()).toBe(0)
})

test("a block is added after another from Payload's blocks drawer, and removed again", async () => {
  const blocks = await blocksOnPage()
  await onPage('layout.1').click({ position: { x: 4, y: 4 } })
  await expect.poll(outlined).toBe('Content')
  // Vellum's own text: the next row may as well come to the right.
  expect(await rowButton('add').getAttribute('aria-label')).toBe('Add After')

  await rowButton('add').click()
  await page.locator('.blocks-drawer__block', { hasText: 'Hero' }).click()
  await page.getByRole('button', { name: 'Insert' }).click()

  await expect(page.locator('.blocks-drawer__block').first()).toBeHidden()
  await expect.poll(savedBlocks).toEqual(['hero', 'content', 'hero', 'cards'])
  await expect.poll(blocksOnPage).toEqual([blocks[0], blocks[1], '', blocks[2]])
  await expect.poll(outlined).toBe('Hero')
  await expect(page.locator('#layout-row-2')).toBeInViewport()

  await rowButton('remove').click()

  await expect.poll(savedBlocks).toEqual(['hero', 'content', 'cards'])
  await expect.poll(blocksOnPage).toEqual(blocks)
})

test('links in the page do not navigate', async () => {
  const url = await preview.locator('body').evaluate(() => window.location.href)

  await preview.locator('a[href="https://payloadcms.com"]').click()

  await page.waitForTimeout(500)
  expect(await preview.locator('body').evaluate(() => window.location.href)).toBe(url)
})

test('in the expanded preview, text is typed on the page and other fields open in a popover', async () => {
  await page.click('button[aria-label="Expand"]')
  await expect(form()).toBeHidden()

  await onPage('layout.0.heading').click()
  await expect.poll(typingOnPage).toBe('layout.0.heading')
  await expect(form()).toBeHidden()

  await onPage('layout.1.richText').click()
  await expect(popover()).toBeVisible()
  await expect.poll(focusedIn).toBe('popover')
  await expect(form()).toBeHidden()

  // A click on nothing in particular on the page closes it.
  await preview.locator('body').click({ position: { x: 4, y: 4 } })
  await expect(popover()).toBeHidden()
})

/** An element of the page the overlay found by its content, with this path. */
const found = (path: string) => preview.locator(`[data-vellum-match="${path}"]`)

/** The paths the overlay found on the page, in order, with each element's tag. */
const foundOnPage = () =>
  preview
    .locator('[data-vellum-match]')
    .evaluateAll((elements) =>
      elements.map(
        (element) => `${element.getAttribute('data-vellum-match')} ${element.tagName.toLowerCase()}`,
      ),
    )

test('on a page without data-vellum, blocks, rows and fields are found by their content', async () => {
  await openPage('found-by-content')

  await expect.poll(foundOnPage).toEqual([
    'title h1',
    'slug code',
    'layout.0 section',
    'layout.0.heading h2',
    'layout.0.intro p',
    'layout.0.image img',
    'layout.0.author span',
    'layout.0.ctaLabel strong',
    'layout.1 section',
    'layout.1.heading h2',
    'layout.1.members.0 li',
    'layout.1.members.0.photo img',
    'layout.1.members.0.name h3',
    'layout.1.members.0.role p',
    'layout.1.members.1 li',
    'layout.1.members.1.photo img',
    'layout.1.members.1.name h3',
    'layout.1.members.1.role p',
    'layout.2 section',
    'layout.2.richText div',
    'layout.3 section',
    'layout.3.items.0 div',
    'layout.3.items.0.title span',
    'layout.3.items.1 div',
    'layout.3.items.1.title span',
  ])
  expect(await preview.locator('[data-vellum]').count()).toBe(0)
  // The hero and the second member show the same image: each is found in its own block.
  await expect(found('layout.0.image')).toHaveAttribute('src', /lagoon/)
  await expect(found('layout.1.members.1.photo')).toHaveAttribute('src', /lagoon/)
})

test('a field found by its content is typed into on the page, and found again after the save', async () => {
  const name = found('layout.1.members.0.name')
  const before = await name.innerText()

  await name.click()

  await expect.poll(typingOnPage).toBe('layout.1.members.0.name')
  await expect.poll(outlined).toBe('Team › Member 01 › Name')
  await caretToEnd()
  await page.keyboard.type('!')
  await expect(inForm('layout.1.members.0.name')).toHaveValue(`${before}!`)
  await page.keyboard.press('Escape')
  await expect.poll(typingOnPage).toBeNull()
  await expect.poll(() => saved('layout.1.members.0.name')).toBe(`${before}!`)
  await page.waitForTimeout(800)
  await expect(found('layout.1.members.0.name')).toHaveText(`${before}!`)
})

test("an accordion's title, under the button that opens its item, is typed into on the page", async () => {
  const title = found('layout.3.items.0.title')
  const button = preview.locator('.dev-accordion button').first()
  await title.scrollIntoViewIfNeeded()
  // The button's ::after lies over the title and takes the click.
  await title.click({ force: true, position: await letterAt(title, 'does', 0) })

  await expect.poll(typingOnPage).toBe('layout.3.items.0.title')
  await expect.poll(outlined).toBe('Accordion › Item 01 › Title')
  await expect.poll(caretOnPage).toBe('What |does Vellum edit?')
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  // The accordion's keys don't take the text's: ArrowDown would focus the next item's button.
  await page.keyboard.press('ArrowDown')
  expect(await typingOnPage()).toBe('layout.3.items.0.title')
  await caretToEnd()
  await page.keyboard.type('!')
  await expect(inForm('layout.3.items.0.title')).toHaveValue('What does Vellum edit?!')
  // Nothing lies over the text while it is typed into: a click moves the caret.
  await title.click({ position: await letterAt(title, 'What', 1) })
  await expect.poll(caretOnPage).toBe('W|hat does Vellum edit?!')
  await page.keyboard.press('Escape')
  await expect.poll(typingOnPage).toBeNull()
  await expect(button).toHaveAttribute('aria-expanded', 'false')
})

test("a click beside an accordion's title opens its item, whose text can be edited then", async () => {
  const button = preview.locator('.dev-accordion button').first()
  await button.locator('[aria-hidden]').click({ force: true })

  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(outlined).toBe('Accordion › Item 01')
  const body = found('layout.3.items.0.body')
  await expect(body).toBeVisible()
  await body.click()
  await expect.poll(typingOnPage).toBe('layout.3.items.0.body')
  await page.keyboard.press('Escape')
  await expect.poll(typingOnPage).toBeNull()
})

test('text typed in the form shows on the page at once, and stays found', async () => {
  const heading = found('layout.1.heading')
  const before = await inForm('layout.1.heading').inputValue()
  const release = await holdRefreshes()

  await typeInForm('layout.1.heading', ' at work')

  await expect(heading).toHaveText(`${before} at work`, { timeout: 1500 })
  await release()
  await expect.poll(() => saved('layout.1.heading')).toBe(`${before} at work`)
  await page.waitForTimeout(800)
  await expect(found('layout.1.heading')).toHaveText(`${before} at work`)
})

test('an image found by its file opens in a popover', async () => {
  await found('layout.1.members.1.photo').click()

  await expect(popover()).toBeVisible()
  await expect.poll(outlined).toBe('Team › Member 02 › Photo')
  await preview.locator('body').click({ position: { x: 4, y: 4 } })
  await expect(popover()).toBeHidden()
})

test('a block found by its content moves from its toolbar, and the paths follow it', async () => {
  const team = await found('layout.1.heading').innerText()
  const hero = await found('layout.0.heading').innerText()
  await found('layout.1').click({ position: { x: 4, y: 4 } })
  await expect.poll(outlined).toBe('Team')

  await rowButton('moveUp').click()

  await expect.poll(savedBlocks).toEqual(['team', 'hero', 'content', 'accordion'])
  await expect(found('layout.0.heading')).toHaveText(team)
  await expect(found('layout.1.heading')).toHaveText(hero)
  await expect(found('layout.0.members.1.name')).toBeVisible()
  await expect.poll(outlined).toBe('Team')

  await rowButton('moveDown').click()

  await expect.poll(savedBlocks).toEqual(['hero', 'team', 'content', 'accordion'])
  await expect(found('layout.0.heading')).toHaveText(hero)
  await expect(found('layout.1.heading')).toHaveText(team)
  await expect.poll(outlined).toBe('Team')
})

test('no errors in the console', () => {
  expect([...new Set(errors)]).toEqual([])
})
