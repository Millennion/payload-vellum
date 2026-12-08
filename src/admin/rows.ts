import type { RowAction } from '../protocol.js'
import type { RowList } from './resolvePath.js'

/**
 * What Payload's row menu offers for a block or array row, so the page offers
 * the same: moving when the field is sortable and the row isn't at that end,
 * adding and duplicating while there are fewer rows than `maxRows`, removing.
 * Nothing when the form shows the field read-only, or while one of its rows
 * is loading: Payload builds a new row's fields on the server, and their
 * arrival would undo an action taken meanwhile. `minRows` doesn't stop a
 * removal, as in Payload: the form reports it when the document is saved.
 */
export const rowActions = ({
  list,
  loading = false,
  readOnly,
  rowCount,
  rowIndex,
}: {
  list: RowList
  /** Whether a row of the field is loading. */
  loading?: boolean
  readOnly: boolean
  rowCount: number
  rowIndex: number
}): RowAction[] => {
  if (readOnly || loading || rowIndex < 0 || rowIndex >= rowCount) {
    return []
  }
  const sortable = list.field.admin?.isSortable ?? true
  const full = Boolean(list.field.maxRows && rowCount >= list.field.maxRows)
  const actions: RowAction[] = []
  if (sortable && rowIndex > 0) {
    actions.push('moveUp')
  }
  if (sortable && rowIndex < rowCount - 1) {
    actions.push('moveDown')
  }
  if (!full) {
    actions.push('add', 'duplicate')
  }
  actions.push('remove')
  return actions
}

/**
 * Whether a row dragged on the page may go to index `to` of its list: it may
 * move up or down (`rowActions`), and `to` is another row's place.
 */
export const canMoveTo = ({
  actions,
  rowCount,
  rowIndex,
  to,
}: {
  actions: RowAction[]
  rowCount: number
  rowIndex: number
  to: number
}) =>
  (actions.includes('moveUp') || actions.includes('moveDown')) &&
  Number.isInteger(to) &&
  to >= 0 &&
  to < rowCount &&
  to !== rowIndex

/** The row's index in its list, from its path: `layout.2` gives 2. */
export const rowIndexOf = (path: string, list: RowList) => Number(path.slice(list.path.length + 1))
