/**
 * The elements marked with a path: by the project with `data-vellum`, or by
 * the overlay with `data-vellum-match` where it found a row or field by its
 * content. Imports nothing: it runs on any frontend.
 */
import type { PageContent } from '../protocol.js'

import { MATCH_ATTRIBUTE, PATH_ATTRIBUTE } from '../protocol.js'
import { matchPage } from './match.js'

/** Selects every marked element. */
export const MARKED = `[${PATH_ATTRIBUTE}],[${MATCH_ATTRIBUTE}]`

/** The path an element is marked with, the project's own first. */
export const pathOf = (element: Element): null | string =>
  element.getAttribute(PATH_ATTRIBUTE) ?? element.getAttribute(MATCH_ATTRIBUTE)

/** Selects the elements marked with `path`. */
export const withPath = (path: string): string => {
  const value = CSS.escape(path)
  return `[${PATH_ATTRIBUTE}="${value}"],[${MATCH_ATTRIBUTE}="${value}"]`
}

/** Selects the elements marked with a path that starts with `prefix`. */
export const withPathPrefix = (prefix: string): string => {
  const value = CSS.escape(prefix)
  return `[${PATH_ATTRIBUTE}^="${value}"],[${MATCH_ATTRIBUTE}^="${value}"]`
}

/**
 * Marks the rows and fields of `content` found on the page with
 * `data-vellum-match`, and takes the mark off elements that no longer show
 * theirs; with no content, takes off every mark. A field wins over a row on
 * the same element, and the project's `data-vellum` over both. A mark stays
 * where its path is no longer found while its element is still there and not
 * another's: text typed in the form shows on the page before the save that
 * sends the new content, and a value inside a longer text not even then.
 * Returns whether any mark changed.
 */
export const markByContent = (root: Element, content: null | PageContent): boolean => {
  const previous = new Map<Element, string>(
    Array.from(root.querySelectorAll(`[${MATCH_ATTRIBUTE}]`), (element) => [
      element,
      element.getAttribute(MATCH_ATTRIBUTE)!,
    ]),
  )
  const next = new Map<Element, string>()
  if (content) {
    const marked = Array.from(
      root.querySelectorAll(`[${PATH_ATTRIBUTE}]`),
      (element): [Element, string] => [element, element.getAttribute(PATH_ATTRIBUTE)!],
    )
    const result = matchPage(root, { ...content, marked })
    for (const [path, { element, how }] of result.rows) {
      if (how !== 'marked') {
        next.set(element, path)
      }
    }
    for (const [path, { elements }] of result.fields) {
      for (const element of elements) {
        next.set(element, path)
      }
    }
    const found = new Set(next.values())
    const known = new Set([...content.fields.map((field) => field.path), ...content.rows])
    for (const [element, path] of previous) {
      if (element.isConnected && known.has(path) && !found.has(path) && !next.has(element)) {
        next.set(element, path)
      }
    }
  }
  for (const element of next.keys()) {
    if (element.hasAttribute(PATH_ATTRIBUTE)) {
      next.delete(element)
    }
  }
  let changed = false
  for (const [element, path] of previous) {
    if (next.get(element) !== path) {
      element.removeAttribute(MATCH_ATTRIBUTE)
      changed = true
    }
  }
  for (const [element, path] of next) {
    if (element.getAttribute(MATCH_ATTRIBUTE) !== path) {
      element.setAttribute(MATCH_ATTRIBUTE, path)
      changed = true
    }
  }
  return changed
}
