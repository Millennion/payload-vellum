/**
 * Typing on the page. The text node that shows a field's value in a marked
 * element becomes editable in place once the admin allows it (`vellum:edit`).
 * An element that holds nothing else is made editable itself; in one that
 * decorates the value (`Start editing →`, a title with a badge) the value's
 * text node is wrapped for the time of typing, so the decoration stays as it
 * is. Edits stay plain text; each one goes to the admin, which writes it into
 * Payload's form. Imports nothing: it runs on any frontend.
 */
import type { TextRange } from './caret.js'

type Pending = { clicked: null | TextRange; element: HTMLElement; nodes: Text[]; path: string }

type Editing = {
  /** The marked element. */
  element: HTMLElement
  /** The element made editable: the marked one, or a wrapper around the value's text node. */
  host: HTMLElement
  multiline: boolean
  /** The text node the page rendered: React keeps updating this one. */
  original: Text
  /** The host's own outline, which the browser's focus ring replaces while it is typed into. */
  outline: string
  path: string
  /** Gives the pointer back to what lies on top of the text. */
  recover: () => void
  whiteSpace: string
}

/** The element that wraps a decorated value's text node while it is typed into. */
const WRAPPER = 'vellum-text'

export type TextEditor = {
  /** Whether the event target lies in the text being edited. */
  contains: (target: EventTarget | null) => boolean
  destroy: () => void
  /** Whether text is being edited; with an element, whether it is that element's or lies in it. */
  isEditing: (element?: Element) => boolean
  /**
   * Notes a click on a marked element, with the caret position under the
   * pointer or the text the editor selected (`clickedRange`). Returns the
   * element's own texts, or undefined if it holds none.
   */
  prepare: (element: Element, path: string, clicked: null | TextRange) => string[] | undefined
  /**
   * Starts editing the text node at index `text` of the element `prepare`
   * noted, if it is still the one and still holds that node.
   */
  start: (path: string, multiline: boolean, text: number) => void
  /** Stops editing and shows `value` again. */
  stop: (path: string, value: string) => void
}

/**
 * The one text node an element holds, if it holds nothing else. An empty
 * element doesn't count: React renders no node for an empty string beside
 * siblings (`{title}{badge}`) and adds its own once there is text, so a node
 * added here would show twice.
 */
export const soleTextNode = (element: Element): null | Text => {
  const nodes = element.childNodes
  return nodes.length === 1 && nodes[0] instanceof Text ? nodes[0] : null
}

/**
 * The element's own text nodes, in order. React renders a value beside other
 * content as a text node of its own (`{label} →` gives `Start editing` and
 * ` →`), so the value's node is among them.
 */
export const textNodes = (element: Element): Text[] =>
  Array.from(element.childNodes).filter((node): node is Text => node instanceof Text)

/** The element's one own text node that shows `value`; null if none does, or more than one. */
export const valueNode = (element: Element, value: string): null | Text => {
  const matches = textNodes(element).filter((node) => node.nodeValue === value)
  return matches.length === 1 ? matches[0] : null
}

/**
 * The text typed into an element. Typing keeps line breaks as `\n` in Chrome;
 * other browsers may add `<br>` or block elements, read here as line breaks.
 * A last `<br>` only holds an empty last line open.
 */
export const typedText = (element: Node): string => {
  let text = ''
  const nodes = Array.from(element.childNodes)
  for (const [index, node] of nodes.entries()) {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.nodeValue ?? ''
    } else if (node.nodeName === 'BR') {
      text += index < nodes.length - 1 ? '\n' : ''
    } else {
      text += (text && !text.endsWith('\n') ? '\n' : '') + typedText(node)
    }
  }
  return text
}

/**
 * Lets the pointer through what lies on top of an element's text: a button's
 * `::after` stretched over its label, a card's stretched link. Then clicks
 * and drags reach the text while it is typed into. Returns the undo.
 */
const uncover = (host: HTMLElement): (() => void) => {
  const changed = new Map<HTMLElement, string>()
  const letThrough = (element: HTMLElement, value: string) => {
    if (!changed.has(element)) {
      changed.set(element, element.style.pointerEvents)
    }
    element.style.pointerEvents = value
  }
  for (const rect of Array.from(host.getClientRects())) {
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    const under = document.elementsFromPoint(x, y)
    // What lies above the text there; nothing if the text itself isn't there.
    const above = under.slice(
      0,
      Math.max(
        under.findIndex((element) => host.contains(element)),
        0,
      ),
    )
    for (const element of above) {
      // Vellum's own overlay takes no pointer, but its toolbar.
      if (!(element instanceof HTMLElement) || element.localName.startsWith('vellum-')) {
        continue
      }
      letThrough(element, 'none')
      if (element.contains(host)) {
        // The text sits inside what covers it: it takes the pointer again.
        letThrough(host, 'auto')
      }
    }
  }
  return () => changed.forEach((value, element) => (element.style.pointerEvents = value))
}

/** Inserts text at the caret as typing would, keeping the browser's undo history. */
const insertText = (text: string) => {
  // execCommand is deprecated but is still the only way to keep undo working.
  document.execCommand('insertText', false, text)
}

export const createTextEditor = ({
  onEnd,
  onInput,
}: {
  /** Editing ended: the element shows its text the way the page rendered it again. */
  onEnd: () => void
  onInput: (path: string, value: string) => void
}): TextEditor => {
  let pending: null | Pending = null
  let editing: Editing | null = null

  const onBeforeInput = (event: InputEvent) => {
    if (!editing) {
      return
    }
    const { inputType } = event
    if (inputType === 'insertParagraph' || inputType === 'insertLineBreak') {
      // A textarea takes the line break as the browser types it; Enter ends
      // typing into a text field.
      if (!editing.multiline) {
        event.preventDefault()
        finish()
      }
      return
    }
    if (!editing.multiline) {
      // A text field holds one line: pasted or dropped line breaks become spaces.
      const data = event.data ?? event.dataTransfer?.getData('text/plain') ?? ''
      if (/[\r\n]/.test(data)) {
        event.preventDefault()
        insertText(data.replace(/\s*[\r\n]\s*/g, ' '))
      }
    }
  }

  const onInputEvent = () => {
    if (editing) {
      onInput(editing.path, typedText(editing.host))
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      finish()
    }
    // Keys are the text's: the page doesn't act on them (an accordion's
    // button its arrows, Home and End, a site's shortcuts).
    event.stopPropagation()
  }

  const ownKey = (event: KeyboardEvent) => event.stopPropagation()

  const onBlur = () => finish()

  function finish(value?: string) {
    if (!editing) {
      return
    }
    const { element, host, original, outline, recover, whiteSpace } = editing
    editing = null
    host.removeEventListener('beforeinput', onBeforeInput)
    host.removeEventListener('input', onInputEvent)
    host.removeEventListener('keydown', onKeyDown)
    host.removeEventListener('keypress', ownKey)
    host.removeEventListener('keyup', ownKey)
    host.removeEventListener('blur', onBlur)
    recover()
    if (host.ownerDocument.activeElement === host) {
      host.blur()
    }
    if (value !== undefined) {
      host.textContent = value
    }
    const text = typedText(host)
    if (host === element) {
      element.removeAttribute('contenteditable')
      element.style.outline = outline
      element.style.whiteSpace = whiteSpace
      // Typing can replace the text node; React would then update a detached one.
      if (element.childNodes.length !== 1 || element.firstChild !== original) {
        original.nodeValue = text
        element.replaceChildren(original)
      }
    } else {
      // The text node goes back where React put it, and the wrapper goes away.
      original.nodeValue = text
      host.replaceWith(original)
    }
    window.getSelection()?.removeAllRanges()
    onEnd()
  }

  const prepare: TextEditor['prepare'] = (element, path, clicked) => {
    pending = null
    const nodes = textNodes(element)
    if (!nodes.length || !(element instanceof HTMLElement)) {
      return undefined
    }
    pending = { clicked, element, nodes, path }
    return nodes.map((node) => node.nodeValue ?? '')
  }

  const start: TextEditor['start'] = (path, multiline, text) => {
    const noted = pending
    pending = null
    if (!noted || noted.path !== path || !noted.element.isConnected) {
      return
    }
    finish()
    const { clicked, element } = noted
    const original = noted.nodes[text]
    if (original?.parentNode !== element) {
      return
    }
    let host = element
    if (element.childNodes.length !== 1) {
      host = document.createElement(WRAPPER)
      element.insertBefore(host, original)
      host.append(original)
    }
    editing = {
      element,
      host,
      multiline,
      original,
      outline: host.style.outline,
      path,
      recover: uncover(host),
      whiteSpace: host.style.whiteSpace,
    }
    host.setAttribute('contenteditable', 'plaintext-only')
    // The overlay's selection outline marks what is typed into, a step off it; the browser's
    // focus ring would draw a second one on the element's edge.
    host.style.outline = 'none'
    if (multiline) {
      // Line breaks in the text show while it is edited.
      host.style.whiteSpace = 'pre-wrap'
    }
    host.addEventListener('beforeinput', onBeforeInput)
    host.addEventListener('input', onInputEvent)
    host.addEventListener('keydown', onKeyDown)
    host.addEventListener('keypress', ownKey)
    host.addEventListener('keyup', ownKey)
    host.addEventListener('blur', onBlur)
    host.focus({ preventScroll: true })

    // The caret where the editor clicked, or what they selected; else at the end.
    const range = document.createRange()
    const length = original.nodeValue?.length ?? 0
    const at = (caret: TextRange['start'] | undefined) =>
      caret?.node === original ? Math.min(caret.offset, length) : null
    const start = at(clicked?.start) ?? length
    range.setStart(original, start)
    range.setEnd(original, Math.max(at(clicked?.end) ?? start, start))
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }

  return {
    contains: (target) =>
      Boolean(editing && target instanceof Node && editing.host.contains(target)),
    destroy: () => finish(),
    isEditing: (element) => Boolean(editing && (!element || editing.element.contains(element))),
    prepare,
    start,
    stop: (path, value) => {
      if (editing?.path === path) {
        finish(value)
      }
    },
  }
}
