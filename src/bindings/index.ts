import { PATH_ATTRIBUTE } from '../protocol.js'

export type VellumAttributes = { [PATH_ATTRIBUTE]?: string }

/**
 * Marks the element that renders the field at `path`, a data path such as
 * `layout.2.heading`. Returns no attributes when `enabled` is false, so public
 * pages stay unmarked.
 */
export const fieldAttributes = (path: string, enabled = true): VellumAttributes =>
  enabled ? { [PATH_ATTRIBUTE]: path } : {}

/** Marks the element that renders row `index` of the blocks or array field at `path`. */
export const blockAttributes = (path: string, index: number, enabled = true): VellumAttributes =>
  fieldAttributes(`${path}.${index}`, enabled)
