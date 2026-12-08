import type { ClientField } from 'payload'

/**
 * Whether a field may be typed into on the page, judged from its config and
 * value: a text field (one value) or a textarea, not read-only, whose element
 * on the page has exactly one text node of its own that shows the value,
 * decorated or not (`Start editing →`). `pageTexts` are the element's own text
 * nodes, undefined when it holds none. Returns the index of the value's node.
 * Payload's form has the last word: see `formAcceptsTyping`.
 */
export const typingOnPage = (
  field: ClientField | undefined,
  value: unknown,
  pageTexts: string[] | undefined,
): { multiline: boolean; text: number } | null => {
  if (!pageTexts || !field) {
    return null
  }
  if (field.type !== 'text' && field.type !== 'textarea') {
    return null
  }
  if ((field.type === 'text' && field.hasMany) || field.admin?.readOnly) {
    return null
  }
  const text = value === null || value === undefined ? '' : value
  if (typeof text !== 'string') {
    return null
  }
  // A value shown twice can't tell which one is typed into.
  const index = pageTexts.indexOf(text)
  if (index === -1 || pageTexts.lastIndexOf(text) !== index) {
    return null
  }
  return { multiline: field.type === 'textarea', text: index }
}
