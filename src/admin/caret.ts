/**
 * Putting the cursor in a field where the editor clicked on the page, or
 * selecting what they selected there. The page sends the text around it
 * (`CaretContext`); it is looked up in what the field lets the editor type
 * into: its editable text (Lexical's) and its text inputs (a text field's, a
 * Lexical block's fields).
 */
import type { CaretContext } from '../protocol.js'

type Position = { node: Text; offset: number }

/** Where the cursor goes, or what is selected: in editable text, or in a text input. */
export type CaretSpot =
  | { end: number; input: HTMLInputElement | HTMLTextAreaElement; start: number }
  | { end: Position; start: Position }

/** Fewest characters around a place that must match, unless the page sent fewer. */
const MIN_MATCH = 8

/** Inputs that take a caret: `setSelectionRange` throws on the others. */
const TEXT_INPUT =
  'input:not([type]), input[type="text"], input[type="search"], input[type="tel"], input[type="url"], textarea'

/** How many characters before `index` in `text` end like `before`. */
const behind = (text: string, index: number, before: string) => {
  let count = 0
  while (
    count < before.length &&
    count < index &&
    text[index - count - 1] === before[before.length - count - 1]
  ) {
    count++
  }
  return count
}

/** How many characters from `index` in `text` start like `after`. */
const ahead = (text: string, index: number, after: string) => {
  let count = 0
  while (count < after.length && index + count < text.length && text[index + count] === after[count]) {
    count++
  }
  return count
}

/**
 * Where in `text` (whitespace left out, as in `context`) the cursor goes, or
 * what it selects: the place whose characters before end like
 * `context.before` and whose characters after start like `context.after`, by
 * the most characters; the first such place if several match as well. A
 * selection must show the same text in the field; where it doesn't, the
 * cursor goes to where it starts. Null if no place matches enough.
 */
export const caretRange = (
  text: string,
  { after, before, selected = '' }: CaretContext,
): { end: number; start: number } | null => {
  let best: { end: number; start: number } | null = null
  let bestScore = 0
  for (let start = 0; start + selected.length <= text.length; start++) {
    if (selected && !text.startsWith(selected, start)) {
      continue
    }
    const end = start + selected.length
    const score = behind(text, start, before) + selected.length + ahead(text, end, after)
    if (score > bestScore) {
      best = { end, start }
      bestScore = score
    }
  }
  if (best && bestScore >= Math.min(before.length + selected.length + after.length, MIN_MATCH)) {
    return best
  }
  return selected ? caretRange(text, { after: selected + after, before, forward: true }) : null
}

type Place = { at: HTMLInputElement | HTMLTextAreaElement | Text; offset: number }

/** The characters the editor can type into under `root`, whitespace left out, with their places. */
const editableText = (root: Element) => {
  let text = ''
  const places: Place[] = []
  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
  )
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let at: Place['at']
    let value: string
    if (node instanceof Text) {
      // Not Lexical's placeholder, nor the labels and buttons of its images and blocks.
      if (!node.parentElement?.isContentEditable) {
        continue
      }
      at = node
      value = node.data
    } else if (
      (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) &&
      node.matches(TEXT_INPUT) &&
      !node.disabled
    ) {
      at = node
      value = node.value
    } else {
      continue
    }
    for (let offset = 0; offset < value.length; offset++) {
      if (!/\s/.test(value[offset])) {
        text += value[offset]
        places.push({ at, offset })
      }
    }
  }
  return { places, text }
}

/**
 * Where the cursor goes under `root` for a click on the page, or what it
 * selects, if the field shows that text.
 */
export const findCaret = (root: Element, context: CaretContext): CaretSpot | null => {
  const { places, text } = editableText(root)
  const range = caretRange(text, context)
  if (!range) {
    return null
  }
  const { end, start } = range
  /** Before the character at `index`. */
  const before = (index: number) => places[index]
  /** After the character at `index`. */
  const after = (index: number) => ({ ...places[index], offset: places[index].offset + 1 })
  const from =
    end > start || ((context.forward || start === 0) && start < places.length)
      ? before(start)
      : after(start - 1)
  // A selection ends after its last character, if that is in the same input as its start.
  let to = end > start ? after(end - 1) : from
  if (to.at !== from.at && !(to.at instanceof Text && from.at instanceof Text)) {
    to = from
  }
  return from.at instanceof Text
    ? {
        end: { node: to.at as Text, offset: to.offset },
        start: { node: from.at, offset: from.offset },
      }
    : { end: to.offset, input: from.at, start: from.offset }
}

/**
 * Puts the cursor there. Lexical reads the browser's selection when it
 * changes, as it does after a click.
 */
export const placeCaret = (spot: CaretSpot) => {
  if ('input' in spot) {
    spot.input.focus({ preventScroll: true })
    spot.input.setSelectionRange(spot.start, spot.end)
    return
  }
  const { end, start } = spot
  start.node.parentElement
    ?.closest<HTMLElement>('[contenteditable="true"]')
    ?.focus({ preventScroll: true })
  const range = start.node.ownerDocument.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

/** Where the cursor, or a selection's start, is on screen, roughly: its line, or its input. */
export const caretRect = (spot: CaretSpot): DOMRect => {
  if ('input' in spot) {
    return spot.input.getBoundingClientRect()
  }
  const { node, offset } = spot.start
  const range = node.ownerDocument.createRange()
  range.setStart(node, offset)
  const rect = range.getBoundingClientRect()
  return rect.height ? rect : node.parentElement!.getBoundingClientRect()
}
