import type { Appearance } from '../protocol.js'
import type { ResolvedPath } from './resolvePath.js'

/**
 * Field types whose value the page shows as text: a text, a rich text, a
 * number, a date, a select's or radio's label, a related document's title.
 * Uploads and fields holding fields (groups, arrays, blocks) aren't.
 */
const TEXT_TYPES = new Set([
  'checkbox',
  'code',
  'date',
  'email',
  'json',
  'number',
  'point',
  'radio',
  'relationship',
  'richText',
  'select',
  'text',
  'textarea',
])

/** Whether a path names a field the page shows as text, not a row or a container. */
export const showsAsText = (target: ResolvedPath): boolean =>
  !target.list && target.fields.length === 1 && TEXT_TYPES.has(target.fields[0].type)

/** How far the outline of a path's element stands off it on the page. */
export const outlineOffset = (appearance: Appearance, target: ResolvedPath): number =>
  showsAsText(target) ? appearance.offset.text : appearance.offset.other
