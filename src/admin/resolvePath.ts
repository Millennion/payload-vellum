import type {
  ArrayFieldClient,
  BlocksFieldClient,
  ClientBlock,
  ClientField,
  SanitizedBlocksPermissions,
  SanitizedFieldPermissions,
  SanitizedFieldsPermissions,
  StaticLabel,
} from 'payload'

import { getFieldPaths, getFieldPermissions, toWords } from 'payload/shared'

import { blocksOf } from './blocks.js'

/** A container that has to be open before the field shows in Payload's form. */
export type Ancestor =
  | {
      /** Path of the container holding the tabs field: '' for the document, or a row path. */
      containerPath: string
      kind: 'tab'
      tabIndex: number
    }
  | { kind: 'collapsible'; path: string }
  | { kind: 'row'; path: string; rowIndex: number }

/**
 * One labelled step of a path, as Payload's form names it: a block row, an
 * array row (with its number), a group, a named tab or the field itself.
 */
export type Crumb = { label: StaticLabel | undefined; rowIndex?: number }

/** The array or blocks field that holds a row, where the form keeps it. */
export type RowList = {
  field: ArrayFieldClient | BlocksFieldClient
  /** The field's data path: `layout`, `layout.2.items`. */
  path: string
  /** The field's schema path, as `addFieldRow` takes it. */
  schemaPath: string
}

/** What to render for a path: the props `RenderFields` takes, plus the way there. */
export type ResolvedPath = {
  ancestors: Ancestor[]
  /** The labelled steps to the field or row, the target last. */
  crumbs: Crumb[]
  /** The field itself, or a row's fields when the path names a block or array row. */
  fields: ClientField[]
  /** When the path names a block or array row: the field that holds it. */
  list?: RowList
  parentIndexPath: string
  parentPath: string
  /** Read-only from the containers on the way: `RenderFields`' `readOnly`. */
  parentReadOnly: boolean
  parentSchemaPath: string
  /** The permissions the containers hand on to `fields`: `RenderFields`' `permissions`. */
  permissions: Permissions
  /**
   * Whether Payload's form renders the field (or the row's blocks or array
   * field) read-only: `admin.readOnly` on the way, or no field access for the
   * operation. Not counted: the whole form being read-only (locks, no
   * permission to save).
   */
  readOnly: boolean
}

type Options = {
  blocksMap: Record<string, ClientBlock>
  /** `blockType` of the block row at a path, read from the form. */
  getBlockType: (rowPath: string) => string | undefined
  /** `create` for a new document, `update` otherwise: field access is checked for it. */
  operation?: 'create' | 'update'
  /** The document's field permissions (`docPermissions.fields`); all allowed when left out. */
  permissions?: SanitizedFieldsPermissions
  /** The document's schema path: the collection or global slug. */
  rootSchemaPath: string
}

/** Field permissions as Payload's form hands them on to subfields. */
export type Permissions = SanitizedFieldPermissions | SanitizedFieldsPermissions | undefined

/** What the form passes on to the fields inside a container: permissions and read-only. */
type Access = { permissions: Permissions; readOnly: boolean }

/** The permissions a group, array or named tab hands to its fields, as Payload's form does. */
const subfieldPermissions = (permissions: Permissions): Permissions =>
  permissions === true ? true : permissions && 'fields' in permissions ? permissions.fields : permissions

/**
 * The permissions a block row hands to its fields, as Payload's `BlockRow`
 * picks them: the block's own, or read only when there are none.
 */
const blockPermissions = (permissions: Permissions, slug: string): Permissions => {
  if (permissions === true) {
    return true
  }
  // The blocks field's own permissions: its `blocks` are per block slug.
  const { blocks } = (permissions ?? {}) as { blocks?: SanitizedBlocksPermissions }
  const block = blocks === true ? true : blocks?.[slug]
  if (block === true) {
    return true
  }
  // Without the block's own permissions its fields show, read-only.
  return block?.fields ?? ({ read: true } as unknown as Permissions)
}

/**
 * Read-only for a field the way Payload's `RenderFields` decides it: the
 * container's read-only unless the field says `readOnly: false`, its own
 * `admin.readOnly`, or no access for the operation. Also returns the
 * permissions the field hands on.
 */
const fieldAccess = (
  field: ClientField,
  parentPath: string,
  { permissions, readOnly: parentReadOnly }: Access,
  operation: 'create' | 'update',
): Access => {
  const access = getFieldPermissions({
    field,
    operation,
    parentName: parentPath.split('.').pop() ?? '',
    permissions: (permissions ?? {}) as SanitizedFieldsPermissions,
  })
  const ownReadOnly = field.admin && 'readOnly' in field.admin ? field.admin.readOnly : undefined
  let readOnly = Boolean(parentReadOnly || ownReadOnly)
  if (readOnly && ownReadOnly === false) {
    readOnly = false
  }
  if ('name' in field && (!access.operation || !access.read)) {
    readOnly = true
  }
  return { permissions: access.permissions, readOnly }
}

const isNamed = (path: string) => !path.split('.').pop()!.startsWith('_index-')

/** A label as the client config carries it: Payload has already called label functions. */
const staticLabel = (label: unknown): StaticLabel | undefined =>
  typeof label === 'string' || (typeof label === 'object' && label !== null)
    ? (label as StaticLabel)
    : undefined

/** The label of a field or tab; Payload words the name when there is none. */
const labelOf = (field: object): Crumb['label'] =>
  staticLabel('label' in field ? field.label : undefined) ||
  ('name' in field && typeof field.name === 'string' ? toWords(field.name) : undefined)

/**
 * Finds the field at a data path (`layout.2.heading`) in a document's client
 * fields. Paths are computed with Payload's own `getFieldPaths`, exactly as
 * `RenderFields` does, so unnamed rows, collapsibles and tabs resolve the same
 * way they render.
 */
export const resolvePath = (
  rootFields: ClientField[],
  target: string,
  { blocksMap, getBlockType, operation = 'update', permissions = true, rootSchemaPath }: Options,
): null | ResolvedPath => {
  const walk = (
    fields: ClientField[],
    parentPath: string,
    parentIndexPath: string,
    parentSchemaPath: string,
    containerPath: string,
    ancestors: Ancestor[],
    crumbs: Crumb[],
    parentAccess: Access,
  ): null | ResolvedPath => {
    for (const [index, field] of fields.entries()) {
      const { indexPath, path, schemaPath } = getFieldPaths({
        field,
        index,
        parentIndexPath,
        parentPath,
        parentSchemaPath,
      })
      const access = fieldAccess(field, parentPath, parentAccess, operation)

      if (isNamed(path)) {
        if (path === target) {
          return {
            ancestors,
            crumbs: [...crumbs, { label: labelOf(field) }],
            fields: [field],
            parentIndexPath,
            parentPath,
            parentReadOnly: parentAccess.readOnly,
            parentSchemaPath,
            permissions: parentAccess.permissions,
            readOnly: access.readOnly,
          }
        }
        if (!target.startsWith(`${path}.`)) {
          continue
        }
        const inner: Access = {
          permissions: subfieldPermissions(access.permissions),
          readOnly: access.readOnly,
        }
        if (field.type === 'group') {
          return walk(
            field.fields,
            path,
            '',
            schemaPath,
            containerPath,
            ancestors,
            [...crumbs, { label: labelOf(field) }],
            inner,
          )
        }
        if (field.type === 'array' || field.type === 'blocks') {
          const rowIndex = Number(target.slice(path.length + 1).split('.')[0])
          const rowPath = `${path}.${rowIndex}`
          let rowFields: ClientField[] = []
          let rowSchemaPath = schemaPath
          let rowCrumb: Crumb
          let rowAccess = inner

          if (field.type === 'array') {
            rowFields = field.fields
            rowCrumb = { label: staticLabel(field.labels?.singular), rowIndex }
          } else {
            const blockType = getBlockType(rowPath)
            const block = blocksOf(field, blocksMap).find((block) => block.slug === blockType)
            if (!block) {
              return null
            }
            rowFields = block.fields
            // Payload 4's BlocksField joins these without a separator.
            rowSchemaPath = schemaPath + block.slug
            rowCrumb = { label: staticLabel(block.labels?.singular) || toWords(block.slug) }
            rowAccess = {
              permissions: blockPermissions(access.permissions, block.slug),
              readOnly: access.readOnly,
            }
          }

          const rowAncestors: Ancestor[] = [...ancestors, { kind: 'row', path, rowIndex }]
          const rowCrumbs = [...crumbs, rowCrumb]
          if (target === rowPath) {
            return {
              ancestors: rowAncestors,
              crumbs: rowCrumbs,
              fields: rowFields,
              list: { field, path, schemaPath },
              parentIndexPath: '',
              parentPath: rowPath,
              parentReadOnly: rowAccess.readOnly,
              parentSchemaPath: rowSchemaPath,
              permissions: rowAccess.permissions,
              readOnly: access.readOnly,
            }
          }
          return walk(
            rowFields,
            rowPath,
            '',
            rowSchemaPath,
            rowPath,
            rowAncestors,
            rowCrumbs,
            rowAccess,
          )
        }
        // A field without subfields (rich text, upload…) that the path goes into.
        return null
      }

      if (field.type === 'tabs') {
        for (const [tabIndex, tab] of field.tabs.entries()) {
          const tabPaths = getFieldPaths({
            field: tab,
            index: tabIndex,
            parentIndexPath: indexPath,
            parentPath: path,
            parentSchemaPath: schemaPath,
          })
          const tabAncestors: Ancestor[] = [...ancestors, { containerPath, kind: 'tab', tabIndex }]
          const named = isNamed(tabPaths.path)
          // Only named tabs are a step of the path.
          const tabCrumbs = named
            ? [...crumbs, { label: labelOf(tab) }]
            : crumbs
          // A named tab hands on its own permissions, as Payload's tabs field does.
          const tabPermissions =
            named && 'name' in tab && access.permissions && access.permissions !== true
              ? subfieldPermissions(
                  (access.permissions as Record<string, SanitizedFieldPermissions>)[tab.name],
                )
              : access.permissions
          const tabAccess: Access = { permissions: tabPermissions, readOnly: access.readOnly }
          if (named) {
            if (tabPaths.path === target) {
              return {
                ancestors: tabAncestors,
                crumbs: tabCrumbs,
                fields: tab.fields,
                parentIndexPath: tabPaths.indexPath,
                parentPath: tabPaths.path,
                parentReadOnly: tabAccess.readOnly,
                parentSchemaPath: tabPaths.schemaPath,
                permissions: tabAccess.permissions,
                readOnly: access.readOnly,
              }
            }
            if (!target.startsWith(`${tabPaths.path}.`)) {
              continue
            }
          }
          const found = walk(
            tab.fields,
            tabPaths.path,
            tabPaths.indexPath,
            tabPaths.schemaPath,
            containerPath,
            tabAncestors,
            tabCrumbs,
            tabAccess,
          )
          if (found) {
            return found
          }
        }
        continue
      }

      if ('fields' in field) {
        const found = walk(
          field.fields,
          path,
          indexPath,
          schemaPath,
          containerPath,
          field.type === 'collapsible' ? [...ancestors, { kind: 'collapsible', path }] : ancestors,
          crumbs,
          access,
        )
        if (found) {
          return found
        }
      }
    }
    return null
  }

  return walk(rootFields, '', '', rootSchemaPath, '', [], [], { permissions, readOnly: false })
}
