/**
 * Finding fields in Payload's rendered form. Payload offers no API for this, so
 * these helpers read what its fields render (Payload 4.0.0-beta.12):
 * `id="field-<path with __ for dots>"` on most fields, `data-field-path` on
 * rich text, `id="<blocks path with - for dots>-row-<index>"` on block rows,
 * the `tabs-field__tab-button` class on tab buttons, and
 * `id="field-collapsible-<path with __ for dots>"` around a collapsible, with
 * its `collapsible__toggle` button.
 */
import type { Ancestor } from './resolvePath.js'

export const fieldElementID = (path: string) => `field-${path.replace(/\./g, '__')}`

export const rowElementID = (blocksPath: string, rowIndex: number) =>
  `${blocksPath.split('.').join('-')}-row-${rowIndex}`

/** The form element for a data path: the field, or the row when the path names one. */
export const findFormElement = (root: ParentNode, path: string): HTMLElement | null => {
  const field =
    root.querySelector<HTMLElement>(`#${CSS.escape(fieldElementID(path))}`) ??
    root.querySelector<HTMLElement>(`[data-field-path="${CSS.escape(path)}"]`)
  if (field) {
    return field
  }
  const row = /^(.+)\.(\d+)$/.exec(path)
  return row
    ? root.querySelector<HTMLElement>(`#${CSS.escape(rowElementID(row[1], Number(row[2])))}`)
    : null
}

const FOCUSABLE = 'input:not([type="hidden"]), textarea, select, [contenteditable="true"]'

/** The control the editor types into for a form element: the element itself or the first inside. */
export const formInput = (element: Element | null): HTMLElement | null =>
  element?.matches(FOCUSABLE)
    ? (element as HTMLElement)
    : (element?.querySelector<HTMLElement>(FOCUSABLE) ?? null)

/**
 * Whether Payload's form lets the editor type into a field, given the field's
 * form element: its input isn't disabled or read-only. Payload applies field
 * access, `readOnly` and document locks to that input.
 */
export const formAcceptsTyping = (element: Element) => {
  const input = formInput(element)
  return (
    (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) &&
    !input.disabled &&
    !input.readOnly
  )
}

/** Data path of the field or row that a form element belongs to. */
export const pathFromFormElement = (element: Element | null): null | string => {
  for (let node = element; node; node = node.parentElement) {
    const fieldPath = node.getAttribute('data-field-path')
    if (fieldPath) {
      return fieldPath
    }
    // Not `node.id`: on Payload's form that is its hidden input named `id`.
    const id = node.getAttribute('id') ?? ''
    if (
      id.startsWith('field-') &&
      !id.startsWith('field-_index') &&
      !id.startsWith('field-collapsible-')
    ) {
      // generateFieldID may append `-<edit depth>` or `-<uuid>`
      return id.slice('field-'.length).split('-')[0].replace(/__/g, '.')
    }
    const row = /^([\w-]+)-row-(\d+)$/.exec(id)
    if (row) {
      return `${row[1].replace(/-/g, '.')}.${row[2]}`
    }
  }
  return null
}

/**
 * Opens the tab an ancestor step names, by clicking its button. False while
 * the tabs aren't rendered yet. Takes the first tabs field in the container.
 */
export const openTab = (root: ParentNode, ancestor: Extract<Ancestor, { kind: 'tab' }>) => {
  const scope = ancestor.containerPath ? findFormElement(root, ancestor.containerPath) : root
  const tabs = scope?.querySelector('.tabs-field')
  const button = tabs?.querySelectorAll<HTMLElement>('.tabs-field__tab-button')[ancestor.tabIndex]
  if (!button) {
    return false
  }
  if (!button.className.includes('--active')) {
    button.click()
  }
  return true
}

/**
 * Opens a collapsible by clicking its toggle; `path` is its synthetic path
 * (`layout.0._index-2`). False while it isn't rendered yet: Payload renders a
 * collapsible only once it has read the user's preferences.
 */
export const openCollapsible = (root: ParentNode, path: string) => {
  const field = root.querySelector(`#${CSS.escape(`field-collapsible-${path.replace(/\./g, '__')}`)}`)
  const toggle = field?.querySelector<HTMLElement>('.collapsible__toggle')
  if (!toggle) {
    return false
  }
  if (toggle.getAttribute('aria-expanded') === 'false') {
    toggle.click()
  }
  return true
}
