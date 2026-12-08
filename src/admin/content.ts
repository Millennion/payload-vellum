import type { ClientBlock, ClientField } from 'payload'

import type { ContentField, PageContent } from '../protocol.js'

import { blocksOf } from './blocks.js'

type Data = Record<string, unknown>

type Options = {
  blocksMap: Record<string, ClientBlock>
  /** Whether Payload's form shows the field at a data path: false where its condition fails. */
  isShown: (path: string) => boolean
  /** The field a collection's documents are titled by (`admin.useAsTitle`), if any. */
  titleOf: (collectionSlug: string) => string | undefined
}

const objectOf = (value: unknown): Data | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Data) : undefined

const join = (prefix: string, name: string) => (prefix ? `${prefix}.${name}` : name)

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value])

/** A related document's value, and its collection when the field relates to several. */
const related = (value: unknown, relationTo: string | string[]) => {
  const data = objectOf(value)
  if (data && Array.isArray(relationTo) && 'relationTo' in data && 'value' in data) {
    return { collection: String(data.relationTo), doc: objectOf(data.value) }
  }
  return { collection: Array.isArray(relationTo) ? undefined : relationTo, doc: data }
}

/** The file names an uploaded document is served under: its own and its image sizes'. */
const filesOf = (doc: Data | undefined): string[] => {
  if (!doc) {
    return []
  }
  const sizes = Object.values(objectOf(doc.sizes) ?? {}).map((size) => objectOf(size)?.filename)
  return [doc.filename, ...sizes].filter(
    (name): name is string => typeof name === 'string' && name !== '',
  )
}

/**
 * What a Lexical value shows: its text runs, the labels of the blocks inside
 * it (a link's or button's `label`, as Payload's link field names it), the
 * text of rich text inside those blocks, and its images' file names.
 */
export const lexicalContent = (value: unknown): { files: string[]; texts: string[] } => {
  const texts: string[] = []
  const files: string[] = []
  const visitFields = (fields: unknown) => {
    for (const [key, entry] of Object.entries(objectOf(fields) ?? {})) {
      if (key === 'label' && typeof entry === 'string') {
        texts.push(entry)
      } else if (objectOf(entry)?.root) {
        visit(objectOf(entry)!.root)
      } else if (Array.isArray(entry)) {
        entry.forEach(visitFields)
      } else if (objectOf(entry)) {
        visitFields(entry)
      }
    }
  }
  const visit = (node: unknown) => {
    const data = objectOf(node)
    if (!data) {
      return
    }
    if (data.type === 'text' && typeof data.text === 'string') {
      texts.push(data.text)
    }
    if (data.type === 'block' || data.type === 'inlineBlock') {
      visitFields(data.fields)
    }
    if (data.type === 'upload') {
      files.push(...filesOf(objectOf(data.value)))
    }
    if (Array.isArray(data.children)) {
      data.children.forEach(visit)
    }
  }
  visit(objectOf(value)?.root)
  return { files, texts: texts.filter((text) => text.trim() !== '') }
}

/**
 * What a document shows, for the overlay to find its rows and fields on the
 * page: every block and array row's path, and for each field the page may
 * show, what to look for. `doc` is the document as the page renders it, read
 * with depth 1: uploads and related documents are objects. Fields the form
 * hides (`admin.hidden`, `admin.disabled`, a failing condition) are left out.
 * Paths are data paths, as in the form.
 */
export const pageContent = (fields: ClientField[], doc: Data, options: Options): PageContent => {
  const rows: string[] = []
  const found: ContentField[] = []

  const walk = (list: ClientField[], data: Data | undefined, prefix: string) => {
    for (const field of list) {
      const name = 'name' in field && typeof field.name === 'string' ? field.name : undefined
      const path = name ? join(prefix, name) : prefix
      const admin = field.admin as { disabled?: boolean; hidden?: boolean } | undefined
      if (admin?.hidden || admin?.disabled || (name && !options.isShown(path))) {
        continue
      }
      const value = name ? data?.[name] : undefined
      switch (field.type) {
        case 'array':
          if (Array.isArray(value)) {
            value.forEach((row, index) => {
              rows.push(`${path}.${index}`)
              walk(field.fields, objectOf(row), `${path}.${index}`)
            })
          }
          break
        case 'blocks':
          if (Array.isArray(value)) {
            value.forEach((row, index) => {
              const rowData = objectOf(row)
              const block = blocksOf(field, options.blocksMap).find(
                (block) => block.slug === rowData?.blockType,
              )
              rows.push(`${path}.${index}`)
              if (block) {
                walk(block.fields, rowData, `${path}.${index}`)
              }
            })
          }
          break
        case 'collapsible':
        case 'row':
          walk(field.fields, data, prefix)
          break
        case 'email':
        case 'text':
        case 'textarea': {
          const texts = listOf(value).filter(
            (text): text is string => typeof text === 'string' && text.trim() !== '',
          )
          if (texts.length) {
            found.push({ kind: 'text', path, texts })
          }
          break
        }
        case 'group':
          // A group without a name only groups fields in the form.
          walk(field.fields, name ? objectOf(value) : data, path)
          break
        case 'relationship': {
          const texts = listOf(value).flatMap((entry) => {
            const { collection, doc: relatedDoc } = related(entry, field.relationTo)
            const title = collection && options.titleOf(collection)
            const text = title && title !== 'id' ? relatedDoc?.[title] : undefined
            return typeof text === 'string' && text.trim() !== '' ? [text] : []
          })
          if (texts.length) {
            found.push({ kind: 'relationship', path, texts })
          }
          break
        }
        case 'richText': {
          const { files, texts } = lexicalContent(value)
          if (texts.length || files.length) {
            found.push({ files, kind: 'richText', path, texts })
          }
          break
        }
        case 'tabs':
          for (const tab of field.tabs) {
            const tabName = 'name' in tab && typeof tab.name === 'string' ? tab.name : undefined
            if (tabName) {
              const tabPath = join(prefix, tabName)
              if (options.isShown(tabPath)) {
                walk(tab.fields, objectOf(data?.[tabName]), tabPath)
              }
            } else {
              walk(tab.fields, data, prefix)
            }
          }
          break
        case 'upload': {
          const files = listOf(value).flatMap((entry) =>
            filesOf(related(entry, field.relationTo).doc),
          )
          if (files.length) {
            found.push({ files, kind: 'upload', path })
          }
          break
        }
      }
    }
  }

  walk(fields, doc, '')
  return { fields: found, rows }
}
