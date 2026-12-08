/**
 * Instant patches: typing in Payload's form shows on the page at once, before
 * autosave and the refresh. Payload's preview window sends the form's data
 * with every change (`payload-live-preview`). A marked element with one text
 * node of its own that shows exactly a field's previous value gets the new
 * value written into that node, beside any decoration (`Start editing →`, a
 * title with a badge). Anything else (a value built into a longer string, an
 * empty element, a row that moved) waits for the refresh.
 *
 * A refresh may render an older save than the form has; the newer value is
 * written back before the browser paints, until the server renders it.
 * Imports nothing: it runs on any frontend.
 */
import { MARKED, pathOf, withPath } from './marks.js'
import { soleTextNode, valueNode } from './textEditing.js'

/** The value at a data path (`layout.2.items.1.title`) in the document's data. */
export const valueAt = (data: unknown, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>(
      (value, step) =>
        value !== null && typeof value === 'object'
          ? (value as Record<string, unknown>)[step]
          : undefined,
      data,
    )

/** How a value reads as text on the page; undefined for values that aren't text. */
export const asText = (value: unknown): string | undefined => {
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return value === null || value === undefined ? '' : undefined
}

const rowId = (row: unknown): unknown =>
  row !== null && typeof row === 'object' ? (row as { id?: unknown }).id : undefined

/**
 * Whether every block or array row on the way to `path` is the same row in
 * both: after a row moved, was added or removed, the element at `layout.2`
 * still shows the row that was there until the page refreshes.
 */
export const sameRows = (before: unknown, after: unknown, path: string): boolean => {
  const steps = path.split('.')
  for (let index = 1; index < steps.length; index++) {
    if (/^\d+$/.test(steps[index])) {
      const rowPath = steps.slice(0, index + 1).join('.')
      if (rowId(valueAt(before, rowPath)) !== rowId(valueAt(after, rowPath))) {
        return false
      }
    }
  }
  return true
}

export type Patcher = {
  /** The form's data, from Payload's `payload-live-preview` message. */
  onData: (data: unknown) => void
  /** After DOM changes, e.g. a refresh: write newer values back where an older one shows. */
  onMutations: (records: MutationRecord[]) => void
}

export const createPatcher = ({
  afterWrite,
  isEditing,
}: {
  /** Called after writing into the page, to drop the overlay's own DOM changes. */
  afterWrite: () => void
  /** Whether an element is being typed into on the page: it is left alone. */
  isEditing: (element: Element) => boolean
}): Patcher => {
  let lastData: unknown
  /** Values written into the page that the server hasn't rendered yet, by path. */
  const pending = new Map<string, string>()
  /** The text node written into, by element. */
  const patched = new WeakMap<Element, Text>()

  /**
   * The node written into before, while the element still holds it. React keeps
   * that node when it updates the text; an element that holds nothing but text
   * may get a new one.
   */
  const patchedNode = (element: Element): null | Text => {
    const node = patched.get(element)
    if (!node) {
      return null
    }
    return node.parentNode === element ? node : soleTextNode(element)
  }

  const elementsAt = (path: string) => document.querySelectorAll(withPath(path))

  const onData: Patcher['onData'] = (data) => {
    const previous = lastData
    lastData = data
    // The first data only tells what the page shows.
    if (previous === undefined) {
      return
    }
    const paths = new Set(Array.from(document.querySelectorAll(MARKED), (element) => pathOf(element)!))
    let wrote = false
    for (const path of paths) {
      const before = asText(valueAt(previous, path))
      const after = asText(valueAt(data, path))
      if (before === after) {
        continue
      }
      /** The value written into the page, if any element showed the previous one. */
      let written: string | undefined
      if (before !== undefined && after !== undefined && sameRows(previous, data, path)) {
        for (const element of elementsAt(path)) {
          const node = isEditing(element) ? null : valueNode(element, before)
          if (!node) {
            continue
          }
          node.nodeValue = after
          patched.set(element, node)
          written = after
        }
      }
      if (written !== undefined) {
        pending.set(path, written)
        wrote = true
      } else {
        // The page shows this value only after the refresh. A value written
        // before is outdated now: written back, it would hide the new one.
        pending.delete(path)
      }
    }
    if (wrote) {
      afterWrite()
    }
  }

  const onMutations: Patcher['onMutations'] = (records) => {
    if (!pending.size) {
      return
    }
    const touched = new Set<Element>()
    for (const { target } of records) {
      const element = target instanceof Element ? target : target.parentElement
      if (element) {
        touched.add(element)
      }
    }
    let wrote = false
    for (const [path, value] of pending) {
      for (const element of elementsAt(path)) {
        const node = touched.has(element) && !isEditing(element) ? patchedNode(element) : null
        if (!node) {
          continue
        }
        if (node.nodeValue === value) {
          // The server renders the value now.
          pending.delete(path)
        } else {
          node.nodeValue = value
          wrote = true
        }
      }
    }
    if (wrote) {
      afterWrite()
    }
  }

  return { onData, onMutations }
}
