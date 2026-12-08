/**
 * Messages between Vellum's admin pane and the overlay in the preview iframe.
 * Shared by both sides; imports nothing.
 */

/** The attribute that marks the element rendering a field or a block row. */
export const PATH_ATTRIBUTE = 'data-vellum'

/**
 * The attribute the overlay puts on an element it found by its content: the
 * same path as `data-vellum` would hold. The project's own `data-vellum` wins.
 */
export const MATCH_ATTRIBUTE = 'data-vellum-match'

/**
 * What a field of the document shows on the page, for the overlay to find it
 * by: a text's value, a rich text's text runs and images, an upload's file
 * names, a related document's title.
 */
export type ContentField = {
  /** File names the field shows: an upload's, or a rich text's images. */
  files?: string[]
  kind: 'relationship' | 'richText' | 'text' | 'upload'
  /** The field's data path. */
  path: string
  /** Texts the field shows, each on its own or inside a longer text. */
  texts?: string[]
}

/** What the document shows on the page, as the overlay finds its rows and fields by it. */
export type PageContent = {
  fields: ContentField[]
  /** Every block and array row's path, nested ones too, in data order. */
  rows: string[]
}

/**
 * How the overlay looks on the page. Colours are CSS colours. Offsets are how
 * far an outline stands off its element, in CSS pixels: `text` for fields the
 * page shows as text (text, rich text, a date, a select, a related document's
 * title…), so the outline doesn't touch the letters; `other` for block and
 * array rows, uploads and fields holding fields, outlined where they end.
 * A popover keeps clear of the outline.
 */
export type Appearance = {
  /** Outlines, labels and the row toolbar. */
  color: string
  /** Text and icons on `color`: labels and the row toolbar. */
  contrastColor: string
  /** Fields with a validation error. */
  errorColor: string
  /** Fields the editor may not change. */
  lockedColor: string
  offset: { other: number; text: number }
}

/** Parts of `Appearance`, as the plugin takes them: the rest stays as `DEFAULT_APPEARANCE`. */
export type AppearanceOptions = {
  [Key in keyof Appearance]?: Appearance[Key] extends object ? Partial<Appearance[Key]> : Appearance[Key]
}

export const DEFAULT_APPEARANCE: Appearance = {
  color: '#2f6fed',
  contrastColor: '#ffffff',
  errorColor: '#d93025',
  lockedColor: '#6b6b6b',
  offset: { other: 0, text: 4 },
}

const colorOr = (value: unknown, fallback: string) =>
  typeof value === 'string' && value.trim() ? value.trim() : fallback

const offsetOr = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

/** The appearance with `options` over the defaults; values that aren't a colour or a number are left out. */
export const resolveAppearance = (options: AppearanceOptions = {}): Appearance => ({
  color: colorOr(options.color, DEFAULT_APPEARANCE.color),
  contrastColor: colorOr(options.contrastColor, DEFAULT_APPEARANCE.contrastColor),
  errorColor: colorOr(options.errorColor, DEFAULT_APPEARANCE.errorColor),
  lockedColor: colorOr(options.lockedColor, DEFAULT_APPEARANCE.lockedColor),
  offset: {
    other: offsetOr(options.offset?.other, DEFAULT_APPEARANCE.offset.other),
    text: offsetOr(options.offset?.text, DEFAULT_APPEARANCE.offset.text),
  },
})

/** A block or array row's path ends in its index: `layout.2`, `layout.2.items.0`. */
export const isRowPath = (path: string) => /\.\d+$/.test(path)

/**
 * While the editor scrolls the form, the page follows: the field at this
 * height of the visible form, as a fraction from its top, is shown at the
 * same height of the page's view.
 */
export const SCROLL_LINE = 1 / 3

/** Where an element is in the page's viewport, in CSS pixels. */
export type Rect = { height: number; left: number; top: number; width: number }

/** How many characters on either side of a click `CaretContext` carries at most. */
export const CARET_CONTEXT = 40

/**
 * Where a click put the caret in the text of a marked element, so the field
 * it opens can take the cursor at the same place: the text just before and
 * just after it, at most `CARET_CONTEXT` characters each. With `selected`,
 * the editor had selected that text there, which the field selects too:
 * `before` comes before it and `after` after it. Whitespace is left out: the
 * page and Payload's field may space the same text differently, between
 * paragraphs for one. With `forward` the caret goes before the next character
 * (it starts a text node or follows a space), else after the one before it
 * (it ends a word).
 */
export type CaretContext = { after: string; before: string; forward: boolean; selected?: string }

/**
 * What can be done to a block or array row from the page, as Payload's row
 * menu does it. `add` adds a row after it: for blocks, Payload's blocks drawer
 * opens in the admin to pick one.
 */
export type RowAction = 'add' | 'duplicate' | 'moveDown' | 'moveUp' | 'remove'

/**
 * The row toolbar's parts with a name: its buttons, and the grip a row is
 * dragged by. The grip works where the row moves up or down.
 */
export type ToolbarPart = 'drag' | RowAction

/** Sent by the overlay to the admin. */
export type OverlayMessage =
  /** A row action chosen on the page, for the row at `path`. */
  | { action: RowAction; path: string; type: 'vellum:row' }
  /**
   * A click on a marked element, and where it is. `texts` are the element's
   * own text nodes, in order, so the admin can tell whether one of them shows
   * just the field's value and may be typed into: `Start editing` in
   * `Start editing →`. `caret` is where the click put the caret in the
   * element's text, or what the editor selected in it.
   */
  | { caret?: CaretContext; path: string; rect: Rect; texts?: string[]; type: 'vellum:select' }
  /**
   * The overlay started. With `matchContent`, it finds the document's rows and
   * fields by their content: the admin sends `vellum:content`.
   */
  | { matchContent: boolean; type: 'vellum:ready'; version: 1 }
  /** The selected element moved (scrolling, a refresh), or is gone (null). */
  | { path: string; rect: null | Rect; type: 'vellum:rect' }
  /** The row at `path` was dragged to another place in its list: index `to`. */
  | { path: string; to: number; type: 'vellum:move' }
  /** Text typed on the page into the field `vellum:edit` allowed. */
  | { path: string; type: 'vellum:input'; value: string }
  /** Every path marked on the page, when they change and after each save. */
  | { paths: string[]; type: 'vellum:paths' }
  /** A click on the page outside any marked element: nothing is selected. */
  | { type: 'vellum:deselect' }

/** Sent by the admin to the overlay. */
export type AdminMessage =
  /**
   * Labels for the paths in `vellum:paths`, and the names of the row
   * toolbar's parts, in the editor's language. `text` names the fields among
   * those paths that the page shows as text: their outlines stand
   * `Appearance.offset.text` off.
   */
  | {
      actions: Record<ToolbarPart, string>
      labels: Record<string, string>
      text: string[]
      type: 'vellum:labels'
    }
  /**
   * Outline a field on the page, or nothing. With `afterRefresh`, the page
   * doesn't show it there yet (a row moved): outline it once the page has
   * refreshed after the next save, and nothing until then.
   */
  | { afterRefresh?: boolean; path: null | string; scroll?: boolean; type: 'vellum:show' }
  /** How the overlay looks, from the plugin's options: sent when the overlay is ready and with labels. */
  | { appearance: Appearance; type: 'vellum:appearance' }
  /**
   * What the document's rows and fields show, as last saved, with the values
   * of the fallback locale where the page shows those: the overlay marks the
   * elements that show them. Sent after each save and when the overlay is ready.
   */
  | { content: PageContent; type: 'vellum:content' }
  /**
   * The state of the page's fields, for the paths in `vellum:paths`, sent when
   * it changes: validation errors by path, as Payload's form shows them once
   * submitted, in the editor's language; the fields the editor may not
   * change (field access, `readOnly`, a locked or read-only document); and
   * what can be done to each block or array row on the page.
   */
  | {
      errors: Record<string, string>
      readOnly: string[]
      rows: Record<string, RowAction[]>
      type: 'vellum:state'
    }
  /**
   * The editor scrolls the form: show the element at `path` with the point
   * `fraction` of its height down at `SCROLL_LINE` of the page's view, as
   * the form shows its field.
   */
  | { fraction: number; path: string; type: 'vellum:scroll' }
  /**
   * The clicked element may be typed into: a text field, or a textarea when
   * multiline. `text` is the index, in the `texts` of `vellum:select`, of the
   * text node that shows the field's value.
   */
  | { multiline: boolean; path: string; text: number; type: 'vellum:edit' }
  /** Stop typing into the field and show `value` again: the form refused the edit. */
  | { path: string; type: 'vellum:stop'; value: string }

export type VellumMessage = AdminMessage | OverlayMessage

export const isVellumMessage = (data: unknown): data is VellumMessage =>
  typeof data === 'object' &&
  data !== null &&
  typeof (data as { type?: unknown }).type === 'string' &&
  (data as { type: string }).type.startsWith('vellum:')
