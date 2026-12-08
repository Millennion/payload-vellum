import type {
  Appearance,
  OverlayMessage,
  PageContent,
  Rect,
  RowAction,
  ToolbarPart,
} from '../protocol.js'

import {
  DEFAULT_APPEARANCE,
  isRowPath,
  isVellumMessage,
  SCROLL_LINE,
} from '../protocol.js'
import { caretContext, clickedRange } from './caret.js'
import { markByContent, MARKED, pathOf, withPath } from './marks.js'
import { createPatcher } from './patches.js'
import { createRowDrag } from './rowDrag.js'
import { createTextEditor } from './textEditing.js'

/** Elements a site stretches over text to make a whole row clickable. */
const CLICKABLE = 'a[href], button, label, summary, [role="button"], [role="link"], [role="tab"]'

export type VellumOverlayOptions = {
  /** Origin of the Payload admin. Defaults to the origin of `document.referrer`. */
  adminOrigin?: string
  /**
   * Finds the document's blocks and fields on the page by what they show,
   * where the page doesn't mark them with `data-vellum`. Defaults to true.
   */
  matchContent?: boolean
  /** Re-renders the page after Payload saved the document, autosave included. */
  refresh: () => void
}

/**
 * How long after a change to the page its rows and fields are found again,
 * at least, and how often while it keeps changing, at most.
 */
const MATCH_DELAY = 50
const MATCH_INTERVAL = 200

/**
 * How long the page waits for its refresh after a row action, at most: a
 * document without autosave isn't saved, and the page isn't refreshed.
 */
const STALE_TIMEOUT = 5000

/**
 * How long the rows stay where a drop put them, at most, before the admin
 * answers that it moved the row: it doesn't when the form no longer allows it.
 */
const MOVE_TIMEOUT = 1000

/** The overlay's styles; its colours are `Appearance`'s, set on the host as custom properties. */
const STYLES = `
  :host {
    --vellum-color: ${DEFAULT_APPEARANCE.color};
    --vellum-contrast-color: ${DEFAULT_APPEARANCE.contrastColor};
    --vellum-error-color: ${DEFAULT_APPEARANCE.errorColor};
    --vellum-locked-color: ${DEFAULT_APPEARANCE.lockedColor};
  }
  /*
   * Placed by left and top, not by a transform: a box makes no stacking
   * context of its own, so every label (z-index 1) shows in front of every
   * box's border.
   */
  .box {
    position: absolute;
    left: 0;
    top: 0;
    box-sizing: border-box;
    border: 1px dashed var(--vellum-color);
    border-radius: 2px;
    pointer-events: none;
  }
  .selected {
    border: 2px solid var(--vellum-color);
  }
  .label {
    position: absolute;
    z-index: 1;
    left: -2px;
    bottom: 100%;
    padding: 0 6px;
    border-radius: 2px 2px 0 0;
    background: var(--vellum-color);
    color: var(--vellum-contrast-color);
    font: 500 11px/1.6 system-ui, sans-serif;
    white-space: nowrap;
  }
  .label svg {
    width: 9px;
    height: 9px;
    margin-right: 4px;
    vertical-align: -1px;
  }
  .locked {
    border-color: var(--vellum-locked-color);
  }
  .locked .label {
    background: var(--vellum-locked-color);
  }
  .invalid,
  .error {
    border-color: var(--vellum-error-color);
  }
  .invalid .label {
    background: var(--vellum-error-color);
  }
  .error {
    border-style: solid;
  }
  .dragged {
    border: 2px solid var(--vellum-color);
    box-shadow: 0 12px 32px rgb(0 0 0 / 18%);
  }
  .toolbar {
    position: fixed;
    z-index: 2;
    left: 0;
    top: 0;
    display: flex;
    border-radius: 3px 3px 0 0;
    background: var(--vellum-color);
    pointer-events: auto;
    user-select: none;
  }
  .grip {
    display: grid;
    place-items: center;
    width: 23px;
    height: 23px;
    color: var(--vellum-contrast-color);
    cursor: grab;
    touch-action: none;
  }
  .toolbar.dragging {
    opacity: 0;
  }
  .toolbar.dragging .grip {
    cursor: grabbing;
  }
  .grip.disabled {
    opacity: 0.4;
    cursor: default;
  }
  .toolbar .grip svg {
    fill: currentColor;
    stroke: none;
  }
  .toolbar button {
    display: grid;
    place-items: center;
    width: 31px;
    height: 23px;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: none;
    color: var(--vellum-contrast-color);
    cursor: pointer;
  }
  .toolbar button:hover:not(:disabled) {
    background: color-mix(in srgb, var(--vellum-color), black 20%);
  }
  .toolbar button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .toolbar button:focus-visible {
    outline: 2px solid var(--vellum-contrast-color);
    outline-offset: -2px;
  }
  .toolbar svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  [hidden] {
    display: none;
  }
`

/** Marks the label of a field the editor may not change. */
const LOCK = `<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M4 7V5a4 4 0 1 1 8 0v2h1v8H3V7h1zm2 0h4V5a2 2 0 1 0-4 0v2z"/></svg>`

/** The grip a row is dragged by, at the start of the toolbar. */
const GRIP = `<svg viewBox="0 0 16 16" aria-hidden="true">${[4, 8, 12]
  .map((y) => `<circle cx="6" cy="${y}" r="1.2"/><circle cx="10" cy="${y}" r="1.2"/>`)
  .join('')}</svg>`

/** The row toolbar's buttons, in the order of Payload's row menu. */
const ROW_ACTIONS: [RowAction, string][] = [
  ['moveUp', '<path d="M8 13V3M4 7l4-4 4 4"/>'],
  ['moveDown', '<path d="M8 3v10M4 9l4 4 4-4"/>'],
  ['add', '<path d="M8 3v10M3 8h10"/>'],
  ['duplicate', '<rect x="5.5" y="5.5" width="8" height="8" rx="1"/><path d="M3 10.5v-7a1 1 0 0 1 1-1h7"/>'],
  ['remove', '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>'],
]

const rectOf = (element: Element): Rect => {
  const { height, left, top, width } = element.getBoundingClientRect()
  return { height, left, top, width }
}

const originOf = (url: string): null | string => {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * Starts Vellum's overlay in a page shown in Payload's live preview: finds
 * the document's blocks and fields on the page by their content, or by
 * `data-vellum`, outlines them, reports clicks on them to the admin, shows
 * the admin's selection, lets text fields be typed into in place, shows text
 * typed in the form at once and refreshes the page after every save.
 * Alt-click reaches the page itself (links, forms, filters).
 *
 * Does nothing outside a preview iframe or popup. Returns a function that
 * removes the overlay.
 */
export const createVellumOverlay = ({
  adminOrigin,
  matchContent = true,
  refresh,
}: VellumOverlayOptions): (() => void) => {
  const admin: null | Window =
    (window.opener as null | Window) ?? (window.parent !== window ? window.parent : null)
  const origin = adminOrigin ?? originOf(document.referrer)

  if (!admin || !origin) {
    return () => {}
  }

  const host = document.createElement('vellum-overlay')
  Object.assign(host.style, {
    inset: '0',
    pointerEvents: 'none',
    position: 'fixed',
    zIndex: '2147483647',
  })
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.innerHTML = `<style>${STYLES}</style>
    <div class="errors"></div>
    <div class="box row" hidden></div>
    <div class="box hover" hidden><span class="label"></span></div>
    <div class="box selected" hidden><span class="label"></span></div>
    <div class="box dragged" hidden></div>
    <div class="toolbar" role="toolbar" hidden><span class="grip">${GRIP}</span>${ROW_ACTIONS.map(
      ([action, icon]) =>
        `<button type="button" data-action="${action}"><svg viewBox="0 0 16 16" aria-hidden="true">${icon}</svg></button>`,
    ).join('')}</div>
    <template class="lock">${LOCK}</template>`
  const [rowBox, hoverBox, selectedBox] = Array.from(shadow.querySelectorAll<HTMLElement>('.box'))
  const toolbar = shadow.querySelector<HTMLElement>('.toolbar')!
  const buttons = Array.from(toolbar.querySelectorAll('button'))
  const grip = toolbar.querySelector<HTMLElement>('.grip')!
  const errorLayer = shadow.querySelector<HTMLElement>('.errors')!
  const lock = shadow.querySelector<HTMLTemplateElement>('.lock')!.content
  /** Outlines around fields with validation errors, reused from draw to draw. */
  const errorBoxes: HTMLElement[] = []
  document.body.append(host)

  let hovered: Element | null = null
  let selected: Element | null = null
  let selectedPath: null | string = null
  /** The selected element's place as last sent to the admin. */
  let sentRect: null | string = null
  let frame = 0
  /** Labels from the admin, by path; the path shows until its label arrives. */
  const labels = new Map<string, string>()
  /** Fields the page shows as text, from the admin: their outlines stand `offset.text` off. */
  let textPaths = new Set<string>()
  /** Colours and offsets, from the plugin's options through the admin. */
  let appearance: Appearance = DEFAULT_APPEARANCE
  /** Validation errors from the admin, by path. */
  let errors = new Map<string, string>()
  /** Paths the editor may not change, from the admin. */
  let readOnly = new Set<string>()
  /** What can be done to each row on the page, from the admin. */
  let rowActions = new Map<string, RowAction[]>()
  /** The names of the toolbar's buttons and grip, in the editor's language. */
  let actionNames: Partial<Record<ToolbarPart, string>> = {}
  /** The row the toolbar shows for. */
  let toolbarPath: null | string = null
  /**
   * After a row action the page shows the old rows until the save and the
   * refresh after it, while Payload's form has the new ones: paths on the
   * page name other rows than in the form. Until then clicks wait and the
   * selection shows nothing; afterwards it follows its path while the page
   * settles.
   */
  let awaiting: 'refresh' | 'save' | null = null
  let awaitingTimer = 0
  let moveTimer = 0
  let followUntil = 0
  let sentPaths: null | string = null
  let pathsChanged = true
  /** A save arrived while text was being typed: refresh once typing ends. */
  let refreshHeld = false
  /** Text was typed since the last save. */
  let unsaved = false
  /** What the document shows, from the admin: its rows and fields are found by it. */
  let content: null | PageContent = null
  let matchTimer = 0
  let lastMatch = 0

  const post = (message: OverlayMessage) => admin.postMessage(message, origin)

  // A refresh while typing would move the caret. After typing, wait for the
  // save of the last edit, or the page would show the text before it.
  const editor = createTextEditor({
    onEnd: () => {
      if (refreshHeld && !unsaved) {
        refreshHeld = false
        refresh()
      }
      scheduleMatch()
    },
    onInput: (path, value) => {
      unsaved = true
      post({ type: 'vellum:input', path, value })
    },
  })

  const patcher = createPatcher({
    // The overlay's own writes aren't changes to react to.
    afterWrite: () => observer.takeRecords(),
    isEditing: (element) => editor.isEditing(element),
  })

  // The drag's moves go through the admin, as the toolbar's buttons do. The
  // rows stay where the drop put them until the page shows them there
  // (`settle`), or go back if the admin doesn't move the row.
  const rowDrag = createRowDrag({
    dragged: shadow.querySelector<HTMLElement>('.dragged')!,
    offset: () => appearance.offset.other,
    onDrop: (path, to) => {
      post({ type: 'vellum:move', path, to })
      clearTimeout(moveTimer)
      moveTimer = window.setTimeout(() => {
        if (!awaiting) {
          rowDrag.release(true)
        }
      }, MOVE_TIMEOUT)
    },
    onEnd: () => {
      toolbar.classList.remove('dragging')
      schedule()
      scheduleMatch()
    },
    // Out of the way: the row and its box show the drag. Still there, so its
    // grip keeps the pointer. The outlines follow the rows from now on.
    onStart: () => {
      toolbar.classList.add('dragging')
      schedule()
    },
  })

  const closestMarked = (target: EventTarget | null): Element | null =>
    target instanceof Element ? target.closest(MARKED) : null

  /**
   * The marked element a pointer event is on: the one around its target, or
   * a field in that one which a link or button on top hides from the pointer
   * (a button's `::after` stretched over its accordion item, a card's
   * stretched link). Not under other elements: a section's content would
   * hide its background image, and the section couldn't be clicked.
   */
  const markedAt = (event: MouseEvent): Element | null => {
    const element = closestMarked(event.target)
    const cover =
      event.target instanceof Element ? event.target.closest(CLICKABLE) : null
    if (!element || !cover || !element.contains(cover)) {
      return element
    }
    for (const under of document.elementsFromPoint(event.clientX, event.clientY)) {
      const marked = closestMarked(under)
      if (marked && marked !== element && element.contains(marked)) {
        return marked
      }
    }
    return element
  }

  /**
   * A toggle in a row that a click on it selects: an accordion's button, a
   * disclosure's summary, a tab. It still opens and closes, so what it hides
   * can be edited too.
   */
  const toggleIn = (row: Element, target: EventTarget | null): Element | null => {
    const toggle =
      target instanceof Element
        ? target.closest('[aria-expanded], summary, [role="tab"]')
        : null
    return toggle && row.contains(toggle) && isRowPath(pathOf(row) ?? '') ? toggle : null
  }

  const byPath = (path: string): Element | null => document.querySelector(withPath(path))

  /**
   * How far an element's outline stands off it: a field the page shows as
   * text keeps clear of its letters, rows and everything else are outlined
   * where they end.
   */
  const offsetOf = (element: Element) => {
    const path = pathOf(element)
    return path && !isRowPath(path) && textPaths.has(path)
      ? appearance.offset.text
      : appearance.offset.other
  }

  /**
   * Puts a box around an element, `offset` pixels out on every side; hides it
   * without one. Returns whether it shows.
   */
  const place = (box: HTMLElement, element: Element | null, offset = 0): element is Element => {
    if (!element?.isConnected) {
      box.hidden = true
      return false
    }
    const rect = element.getBoundingClientRect()
    box.hidden = false
    box.style.left = `${rect.left - offset}px`
    box.style.top = `${rect.top - offset}px`
    box.style.width = `${rect.width + 2 * offset}px`
    box.style.height = `${rect.height + 2 * offset}px`
    return true
  }

  /**
   * Puts a labelled box around an element, standing off it: the field's
   * label, a lock when the editor may not change it, and its validation error.
   */
  const placeLabelled = (box: HTMLElement, element: Element | null) => {
    if (!place(box, element, element ? offsetOf(element) : 0)) {
      return
    }
    const path = pathOf(element)!
    const error = errors.get(path)
    const locked = readOnly.has(path)
    box.classList.toggle('invalid', error !== undefined)
    box.classList.toggle('locked', locked)
    const label = box.firstElementChild!
    const text = labels.get(path) ?? path
    label.textContent = error ? `${text} · ${error}` : text
    if (locked) {
      label.prepend(lock.cloneNode(true))
    }
  }

  /** Outlines every element of a field with a validation error. */
  const placeErrors = () => {
    const invalid = [...errors.keys()].flatMap((path) =>
      Array.from(document.querySelectorAll(withPath(path))),
    )
    while (errorBoxes.length < invalid.length) {
      const box = document.createElement('div')
      box.className = 'box error'
      box.hidden = true
      errorLayer.append(box)
      errorBoxes.push(box)
    }
    for (const [index, box] of errorBoxes.entries()) {
      const element = invalid[index] ?? null
      place(box, element, element ? offsetOf(element) : 0)
    }
  }

  /** The innermost row around an element, or the element itself, that has actions. */
  const rowAround = (element: Element | null): Element | null => {
    for (let current = element; current; current = current.parentElement?.closest(MARKED) ?? null) {
      if (rowActions.get(pathOf(current)!)?.length) {
        return current
      }
    }
    return null
  }

  /**
   * The toolbar of the selected row, or of the row around the selected field,
   * at the top right of its outline; the row gets an outline of its own when
   * it isn't the selection. Payload's row menu decides which buttons work.
   */
  const placeToolbar = () => {
    // It stays put, faded out, while its grip drags the row; the dragged
    // row's box shows the row.
    if (rowDrag.isDragging()) {
      rowBox.hidden = true
      return
    }
    const row = awaiting ? null : rowAround(selected)
    const offset = appearance.offset.other
    place(rowBox, row === selected ? null : row, offset)
    if (!row) {
      toolbar.hidden = true
      toolbarPath = null
      return
    }
    toolbarPath = pathOf(row)!
    const actions = rowActions.get(toolbarPath)!
    const rect = row.getBoundingClientRect()
    // Scrolled out of view.
    toolbar.hidden =
      rect.bottom + offset < 0 || rect.top - offset > window.innerHeight
    if (toolbar.hidden) {
      return
    }
    for (const button of buttons) {
      const action = button.dataset.action as RowAction
      button.disabled = !actions.includes(action)
      const name = actionNames[action] ?? ''
      button.title = name
      button.setAttribute('aria-label', name)
    }
    // The row can be dragged where it can move up or down.
    grip.classList.toggle('disabled', !actions.includes('moveUp') && !actions.includes('moveDown'))
    grip.title = actionNames.drag ?? ''
    const { offsetHeight: height, offsetWidth: width } = toolbar
    const x = Math.min(rect.right + offset, document.documentElement.clientWidth) - width
    const above = rect.top - offset - height
    // Without room above the outline, the toolbar hangs inside it, and stays
    // at the top of the view while the row's top is scrolled away.
    const y = above < 0 ? Math.max(rect.top - offset, 0) : above
    toolbar.style.transform = `translate(${Math.max(x, 0)}px, ${y}px)`
  }

  /** Tells the admin which paths the page marks, when they changed. */
  const reportPaths = () => {
    const paths = [
      ...new Set(Array.from(document.querySelectorAll(MARKED), (element) => pathOf(element)!)),
    ].sort()
    const key = paths.join('\n')
    if (key !== sentPaths) {
      sentPaths = key
      post({ type: 'vellum:paths', paths })
    }
  }

  const draw = () => {
    frame = 0
    if (pathsChanged) {
      pathsChanged = false
      reportPaths()
    }
    rowDrag.update()
    placeErrors()
    placeLabelled(hoverBox, hovered === selected ? null : hovered)
    placeLabelled(selectedBox, selected)
    placeToolbar()
    reportRect()
    // Outlines follow rows while a drag moves them.
    if (rowDrag.isShifting()) {
      schedule()
    }
  }

  /** Tells the admin where the selected element is now, when it moved: a popover follows it. */
  const reportRect = () => {
    if (!selectedPath) {
      return
    }
    const rect = selected?.isConnected ? rectOf(selected) : null
    const key = JSON.stringify(rect)
    if (key !== sentRect) {
      sentRect = key
      post({ type: 'vellum:rect', path: selectedPath, rect })
    }
  }

  const schedule = () => {
    if (!frame) {
      frame = requestAnimationFrame(draw)
    }
  }

  /**
   * Finds the document's rows and fields on the page again, by the admin's
   * content, and marks them. Not while text is typed on the page or rows
   * are dragged or shifted: their elements stay as they are until then.
   */
  const match = () => {
    clearTimeout(matchTimer)
    matchTimer = 0
    if (editor.isEditing() || rowDrag.isDragging() || rowDrag.isShifting()) {
      matchTimer = window.setTimeout(match, MATCH_INTERVAL)
      return
    }
    lastMatch = performance.now()
    if (!markByContent(document.body, content)) {
      return
    }
    pathsChanged = true
    if (selectedPath && !awaiting && (!selected?.isConnected || pathOf(selected) !== selectedPath)) {
      selected = byPath(selectedPath)
    }
    if (hovered && !hovered.matches(MARKED)) {
      hovered = null
    }
    schedule()
  }

  /** Matches soon: once the page has settled, and no more often than every `MATCH_INTERVAL`. */
  const scheduleMatch = () => {
    if (content && !matchTimer) {
      matchTimer = window.setTimeout(
        match,
        Math.max(MATCH_DELAY, lastMatch + MATCH_INTERVAL - performance.now()),
      )
    }
  }

  /**
   * The page shows the rows after a row action now, or never will: the
   * selection shows again. Rows a drop moved lose their shift at once,
   * before the refreshed page is painted, or glide back without a refresh.
   */
  const settle = (refreshed: boolean) => {
    awaiting = null
    clearTimeout(awaitingTimer)
    clearTimeout(moveTimer)
    rowDrag.release(!refreshed)
    scheduleMatch()
    followUntil = performance.now() + 2000
    selected = selectedPath ? byPath(selectedPath) : null
    if (refreshed) {
      selected?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
    schedule()
  }

  const select = (path: null | string, scroll: boolean) => {
    awaiting = null
    clearTimeout(awaitingTimer)
    const changed = path !== selectedPath
    selectedPath = path
    if (changed) {
      sentRect = null
    }
    selected = path ? byPath(path) : null
    // The admin confirms a click on the page: the element is already in view.
    if (scroll && changed && selected) {
      selected.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
    schedule()
  }

  const onPointerOver = (event: PointerEvent) => {
    const element = markedAt(event)
    if (element !== hovered) {
      hovered = element
      schedule()
    }
  }

  const onClick = (event: MouseEvent) => {
    // The overlay's own toolbar.
    if (event.altKey || event.composedPath().includes(host)) {
      return
    }
    if (awaiting) {
      // The page is about to show other rows at these paths.
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (editor.contains(event.target)) {
      // A click in the text being typed moves the caret, and nothing else.
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const element = markedAt(event)
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (!element && !link) {
      // A click on nothing in particular lets go of the selection.
      if (selectedPath) {
        select(null, false)
        post({ type: 'vellum:deselect' })
      }
      return
    }
    // Links don't leave the page being edited, and the page doesn't act on
    // a click that selects, except toggles.
    if (link || !element || !toggleIn(element, event.target)) {
      event.preventDefault()
      event.stopPropagation()
    }
    if (!element) {
      return
    }
    const path = pathOf(element)!
    select(path, false)
    const clicked = clickedRange(element, event)
    post({
      type: 'vellum:select',
      caret: caretContext(element, clicked),
      path,
      rect: rectOf(element),
      texts: editor.prepare(element, path, clicked),
    })
  }

  const onMessage = (event: MessageEvent) => {
    if (event.origin !== origin || event.source !== admin) {
      return
    }
    const { data } = event
    if (typeof data === 'object' && data?.type === 'payload-live-preview' && 'data' in data) {
      patcher.onData(data.data)
      return
    }
    if (typeof data === 'object' && data?.type === 'payload-document-event') {
      if (awaiting === 'save') {
        awaiting = 'refresh'
      }
      // A save can change what a path holds (blocks moved): ask for labels again.
      sentPaths = null
      pathsChanged = true
      schedule()
      unsaved = false
      if (editor.isEditing()) {
        refreshHeld = true
      } else {
        refreshHeld = false
        refresh()
      }
      return
    }
    if (!isVellumMessage(data)) {
      return
    }
    if (data.type === 'vellum:show') {
      if (data.afterRefresh) {
        // Outlined once the page shows it there; nothing until then.
        select(data.path, false)
        awaiting = 'save'
        selected = null
        awaitingTimer = window.setTimeout(() => settle(false), STALE_TIMEOUT)
      } else {
        select(data.path, data.scroll ?? true)
      }
    }
    if (data.type === 'vellum:scroll') {
      // The editor scrolls the form: the page shows its field at the same height.
      const element = byPath(data.path)
      if (element) {
        const rect = element.getBoundingClientRect()
        const by = rect.top + rect.height * data.fraction - window.innerHeight * SCROLL_LINE
        if (Math.abs(by) >= 1) {
          window.scrollBy({ behavior: 'instant', top: by })
        }
      }
    }
    if (data.type === 'vellum:edit') {
      editor.start(data.path, data.multiline, data.text)
    }
    if (data.type === 'vellum:stop') {
      editor.stop(data.path, data.value)
    }
    if (data.type === 'vellum:state') {
      errors = new Map(Object.entries(data.errors))
      readOnly = new Set(data.readOnly)
      rowActions = new Map(Object.entries(data.rows))
      schedule()
    }
    if (data.type === 'vellum:content' && matchContent) {
      content = data.content
      match()
    }
    if (data.type === 'vellum:appearance') {
      appearance = data.appearance
      host.style.setProperty('--vellum-color', appearance.color)
      host.style.setProperty('--vellum-contrast-color', appearance.contrastColor)
      host.style.setProperty('--vellum-error-color', appearance.errorColor)
      host.style.setProperty('--vellum-locked-color', appearance.lockedColor)
      schedule()
    }
    if (data.type === 'vellum:labels') {
      for (const [path, label] of Object.entries(data.labels)) {
        labels.set(path, label)
      }
      textPaths = new Set(data.text)
      actionNames = data.actions
      schedule()
    }
  }

  // A refresh can replace the marked elements: find the selection again.
  const observer = new MutationObserver((records) => {
    patcher.onMutations(records)
    scheduleMatch()
    pathsChanged = true
    if (awaiting === 'refresh') {
      // The page shows the rows after the row action now.
      settle(true)
    } else if (
      selectedPath &&
      !awaiting &&
      (!selected?.isConnected || performance.now() < followUntil)
    ) {
      selected = byPath(selectedPath)
    }
    if (hovered && !hovered.isConnected) {
      hovered = null
    }
    schedule()
  })
  observer.observe(document.body, { characterData: true, childList: true, subtree: true })

  const onToolbarClick = (event: MouseEvent) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null
    if (button && !button.disabled && toolbarPath) {
      post({ type: 'vellum:row', action: button.dataset.action as RowAction, path: toolbarPath })
    }
  }

  const onGripDown = (event: PointerEvent) => {
    if (toolbarPath && !awaiting && !grip.classList.contains('disabled')) {
      rowDrag.start(event, grip, toolbarPath)
    }
  }

  toolbar.addEventListener('click', onToolbarClick)
  grip.addEventListener('pointerdown', onGripDown)
  document.addEventListener('pointerover', onPointerOver)
  // Within one target too: a field may lie under what covers it.
  document.addEventListener('pointermove', onPointerOver)
  document.addEventListener('click', onClick, true)
  window.addEventListener('message', onMessage)
  window.addEventListener('scroll', schedule, true)
  window.addEventListener('resize', schedule)

  // Payload's handshake: the admin starts sending once the preview is ready.
  admin.postMessage({ type: 'payload-live-preview', ready: true }, origin)
  post({ type: 'vellum:ready', matchContent, version: 1 })
  schedule()
  // The page may have rendered before the latest autosave.
  refresh()

  return () => {
    clearTimeout(awaitingTimer)
    clearTimeout(moveTimer)
    clearTimeout(matchTimer)
    markByContent(document.body, null)
    rowDrag.destroy()
    editor.destroy()
    cancelAnimationFrame(frame)
    observer.disconnect()
    document.removeEventListener('pointerover', onPointerOver)
    document.removeEventListener('pointermove', onPointerOver)
    document.removeEventListener('click', onClick, true)
    window.removeEventListener('message', onMessage)
    window.removeEventListener('scroll', schedule, true)
    window.removeEventListener('resize', schedule)
    host.remove()
  }
}
