/**
 * Where a click on the page puts the caret, or what the editor selected
 * there, so the field the click opens can take the cursor at the same place.
 * Imports nothing: it runs on any frontend.
 */
import type { CaretContext } from '../protocol.js'

import { CARET_CONTEXT } from '../protocol.js'

export type Caret = { node: Node; offset: number }

/** A caret (`start` and `end` the same) or a selection in the page's text. */
export type TextRange = { end: Caret; start: Caret }

/** The caret position under a point of the view, as a click would put it. */
export const caretFromPoint = (x: number, y: number): Caret | null => {
  if ('caretPositionFromPoint' in document) {
    const position = document.caretPositionFromPoint(x, y)
    return position && { node: position.offsetNode, offset: position.offset }
  }
  // Safari before 18.4
  const range = (
    document as { caretRangeFromPoint?: (x: number, y: number) => null | Range }
  ).caretRangeFromPoint?.(x, y)
  return range ? { node: range.startContainer, offset: range.startOffset } : null
}

const contains = (rects: DOMRectList, x: number, y: number) =>
  Array.from(rects).some(
    (rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom,
  )

/**
 * The caret position under a point, in an element's text. Where something on
 * top hides the text from the pointer (a button's `::after` stretched over
 * its label), the browser places the caret in that, so the character under
 * the point is looked up here.
 */
export const caretAt = (element: Element, x: number, y: number): Caret | null => {
  const caret = caretFromPoint(x, y)
  if (caret && element.contains(caret.node)) {
    return caret
  }
  const range = document.createRange()
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as null | Text; node; node = walker.nextNode() as null | Text) {
    range.selectNodeContents(node)
    if (!contains(range.getClientRects(), x, y)) {
      continue
    }
    for (let offset = 0; offset < node.length; offset++) {
      range.setStart(node, offset)
      range.setEnd(node, offset + 1)
      const rect = range.getBoundingClientRect()
      if (contains(range.getClientRects(), x, y)) {
        return { node, offset: x < rect.left + rect.width / 2 ? offset : offset + 1 }
      }
    }
  }
  return null
}

/**
 * What a click on an element points at in its text: the page's selection,
 * where the editor selected some of the element's text (cut to the element),
 * else the caret under the pointer. Null if neither lies in the element.
 */
export const clickedRange = (element: Element, event: MouseEvent): null | TextRange => {
  const selection = window.getSelection()
  if (selection && !selection.isCollapsed && selection.rangeCount) {
    const range = selection.getRangeAt(0)
    const inside = document.createRange()
    inside.selectNodeContents(element)
    const startsIn = element.contains(range.startContainer)
    const endsIn = element.contains(range.endContainer)
    if (startsIn || endsIn) {
      if (startsIn) {
        inside.setStart(range.startContainer, range.startOffset)
      }
      if (endsIn) {
        inside.setEnd(range.endContainer, range.endOffset)
      }
      if (inside.toString().trim()) {
        return {
          end: { node: inside.endContainer, offset: inside.endOffset },
          start: { node: inside.startContainer, offset: inside.startOffset },
        }
      }
    }
  }
  const caret = caretAt(element, event.clientX, event.clientY)
  return caret && { end: caret, start: caret }
}

const withoutSpaces = (text: string) => text.replace(/\s+/g, '')

/**
 * The text around a caret or selection in an element, for `vellum:select`.
 * Undefined when it lies outside the element, or the element holds no text.
 */
export const caretContext = (
  element: Element,
  clicked: null | TextRange,
): CaretContext | undefined => {
  if (!clicked || !element.contains(clicked.start.node) || !element.contains(clicked.end.node)) {
    return undefined
  }
  const { end, start } = clicked
  const range = document.createRange()
  range.selectNodeContents(element)
  range.setEnd(start.node, start.offset)
  const before = withoutSpaces(range.toString())
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  const selected = withoutSpaces(range.toString())
  range.selectNodeContents(element)
  range.setStart(end.node, end.offset)
  const after = withoutSpaces(range.toString())
  if (!before && !selected && !after) {
    return undefined
  }
  // A caret that starts a text node or follows a space belongs to the next
  // word, one that ends a word to that word: `foo| bar`, `foo |bar`.
  const ownBefore =
    start.node instanceof Text ? (start.node.nodeValue ?? '').slice(0, start.offset) : ''
  return {
    after: after.slice(0, CARET_CONTEXT),
    before: before.slice(-CARET_CONTEXT),
    forward: !/\S$/.test(ownBefore),
    ...(selected && { selected }),
  }
}
