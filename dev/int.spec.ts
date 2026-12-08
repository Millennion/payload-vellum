import type {
  BlocksFieldClient,
  ClientBlock,
  ClientField,
  Config,
  Payload,
  SanitizedFieldsPermissions,
} from 'payload'

import config from '@payload-config'
import { getPayload } from 'payload'
import { getFieldPaths } from 'payload/shared'
import { vellumPlugin } from 'payload-vellum'
import { blockAttributes, fieldAttributes } from 'payload-vellum/bindings'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import type { AppearanceOptions } from '../src/protocol.js'

import { outlineOffset } from '../src/admin/appearance.js'
import { blocksOf } from '../src/admin/blocks.js'
import { caretRange } from '../src/admin/caret.js'
import { lexicalContent, pageContent } from '../src/admin/content.js'
import { dragText, formatCrumbs, translateLabel, vellumText } from '../src/admin/labels.js'
import { resolvePath } from '../src/admin/resolvePath.js'
import { canMoveTo, rowActions } from '../src/admin/rows.js'
import { typingOnPage } from '../src/admin/typing.js'
import { asText, sameRows, valueAt } from '../src/overlay/patches.js'
import { placeFor, shiftsFor, translateParts, within } from '../src/overlay/rowDrag.js'
import { DEFAULT_APPEARANCE, resolveAppearance } from '../src/protocol.js'

let payload: Payload

beforeAll(async () => {
  payload = await getPayload({ config })
})

afterAll(async () => {
  await payload.destroy()
})

const livePreviewComponent = (slug: 'media' | 'pages') =>
  (
    payload.collections[slug].config.admin.components?.views?.edit as
      | { livePreview?: { Component?: unknown } }
      | undefined
  )?.livePreview?.Component

describe('vellumPlugin', () => {
  test('replaces the live preview pane of enabled collections', () => {
    // The dev app sets an appearance: it reaches the pane as its client props.
    expect(livePreviewComponent('pages')).toEqual({
      clientProps: { appearance: { offset: { text: 5 } } },
      path: 'payload-vellum/client#VellumPreview',
    })
    const plain = vellumPlugin({ collections: { pages: true } })({
      collections: [{ slug: 'pages', fields: [] }],
    } as unknown as Config)
    expect(
      (plain.collections![0].admin?.components?.views?.edit as { livePreview?: { Component?: unknown } })
        ?.livePreview?.Component,
    ).toBe('payload-vellum/client#VellumPreview')
  })

  test('leaves other collections alone', () => {
    expect(livePreviewComponent('media')).toBeUndefined()
  })

  test("adds Vellum's texts in English and German; a project's own translations win", () => {
    const vellumTexts = (config: Config) =>
      Object.fromEntries(
        Object.entries(config.i18n?.translations ?? {}).map(([language, texts]) => [
          language,
          (texts as { vellum?: unknown }).vellum,
        ]),
      )
    expect(vellumTexts(payload.config as unknown as Config)).toEqual({
      de: { addAfter: 'Danach hinzufügen', dragToMove: 'Zum Verschieben ziehen' },
      en: { addAfter: 'Add After', dragToMove: 'Drag to move' },
    })
    const project = vellumPlugin()({
      i18n: { translations: { en: { vellum: { addAfter: 'Insert Next' } } } },
    } as unknown as Config)
    expect(vellumTexts(project)).toEqual({
      de: { addAfter: 'Danach hinzufügen', dragToMove: 'Zum Verschieben ziehen' },
      en: { addAfter: 'Insert Next', dragToMove: 'Drag to move' },
    })
  })
})

describe('appearance', () => {
  test("fills in Vellum's defaults and leaves out values that aren't colours or numbers", () => {
    expect(resolveAppearance()).toEqual(DEFAULT_APPEARANCE)
    expect(
      resolveAppearance({
        color: ' #ff5a00 ',
        errorColor: '',
        offset: { other: Number.NaN, text: 6 },
      } as AppearanceOptions),
    ).toEqual({ ...DEFAULT_APPEARANCE, color: '#ff5a00', offset: { other: 0, text: 6 } })
  })

  test('fields the page shows as text stand off; rows, uploads and groups are outlined where they end', () => {
    const resolve = (path: string, blockType: string) =>
      resolvePath(payload.collections.pages.config.fields as unknown as ClientField[], path, {
        blocksMap: {},
        getBlockType: () => blockType,
        rootSchemaPath: 'pages',
      })!
    const offset = (path: string, blockType = 'hero') =>
      outlineOffset({ ...DEFAULT_APPEARANCE, offset: { other: 1, text: 9 } }, resolve(path, blockType))
    expect(offset('title')).toBe(9)
    expect(offset('layout.0.heading')).toBe(9)
    expect(offset('layout.0.author')).toBe(9)
    expect(offset('layout.0.publishedOn')).toBe(9)
    expect(offset('layout.1.richText', 'content')).toBe(9)
    expect(offset('layout.0.image')).toBe(1)
    expect(offset('layout.0')).toBe(1)
    expect(offset('layout.2.items.1', 'cards')).toBe(1)
  })
})

describe('bindings', () => {
  test('mark fields and rows with their data path', () => {
    expect(fieldAttributes('layout.2.heading')).toEqual({ 'data-vellum': 'layout.2.heading' })
    expect(blockAttributes('layout', 3)).toEqual({ 'data-vellum': 'layout.3' })
  })

  test('mark nothing when disabled', () => {
    expect(fieldAttributes('title', false)).toEqual({})
  })
})

describe('resolvePath', () => {
  const resolve = (path: string, blockType = 'cards') =>
    resolvePath(payload.collections.pages.config.fields as unknown as ClientField[], path, {
      blocksMap: {},
      getBlockType: () => blockType,
      rootSchemaPath: 'pages',
    })
  const names = (path: string, blockType?: string) =>
    resolve(path, blockType)?.fields.map((field) => ('name' in field ? field.name : field.type))

  test('finds a top-level field', () => {
    expect(names('title')).toEqual(['title'])
    expect(resolve('title')?.ancestors).toEqual([])
  })

  test('resolves to the props Payload renders the field with at its own path', () => {
    const target = resolve('layout.2.items.1.title')!
    // the field sits in an unnamed row: Payload passes the row's synthetic path
    expect(target.parentPath).toBe('layout.2.items.1._index-0')
    const { path } = getFieldPaths({
      field: target.fields[0],
      index: 0,
      parentIndexPath: target.parentIndexPath,
      parentPath: target.parentPath,
      parentSchemaPath: target.parentSchemaPath,
    })
    expect(path).toBe('layout.2.items.1.title')
  })

  test('lists the unnamed tab and the rows on the way to a nested field', () => {
    const target = resolve('layout.2.items.1.title')
    expect(names('layout.2.items.1.title')).toEqual(['title'])
    expect(target?.ancestors).toEqual([
      { containerPath: '', kind: 'tab', tabIndex: 0 },
      { kind: 'row', path: 'layout', rowIndex: 2 },
      { containerPath: 'layout.2', kind: 'tab', tabIndex: 0 },
      { kind: 'row', path: 'layout.2.items', rowIndex: 1 },
    ])
  })

  test('a named tab inside a block adds a path segment and opens within the row', () => {
    expect(names('layout.2.footer.note')).toEqual(['note'])
    expect(resolve('layout.2.footer.note')?.ancestors).toEqual([
      { containerPath: '', kind: 'tab', tabIndex: 0 },
      { kind: 'row', path: 'layout', rowIndex: 2 },
      { containerPath: 'layout.2', kind: 'tab', tabIndex: 1 },
    ])
  })

  test('a collapsible adds no path segment but has to be opened', () => {
    expect(names('layout.0.ctaLabel', 'hero')).toEqual(['ctaLabel'])
    expect(resolve('layout.0.ctaLabel', 'hero')?.ancestors).toEqual([
      { containerPath: '', kind: 'tab', tabIndex: 0 },
      { kind: 'row', path: 'layout', rowIndex: 0 },
      { kind: 'collapsible', path: 'layout.0._index-5' },
    ])
  })

  test('a row path selects the fields of that row', () => {
    // with the row's hidden fields, as Payload's block row renders them
    expect(names('layout.0', 'hero')).toEqual([
      'heading',
      'intro',
      'image',
      'author',
      'publishedOn',
      'collapsible',
      'id',
      'blockName',
    ])
    expect(resolve('layout.0', 'hero')?.parentPath).toBe('layout.0')
  })

  test('named tabs add a path segment', () => {
    expect(names('meta.description')).toEqual(['description'])
    expect(resolve('meta.description')?.ancestors).toEqual([
      { containerPath: '', kind: 'tab', tabIndex: 1 },
    ])
  })

  test('unknown paths resolve to nothing', () => {
    expect(resolve('layout.0.missing', 'hero')).toBeNull()
  })
})

describe('vellumText', () => {
  test("a text of Vellum's own in the admin's language, nothing in a language it lacks", () => {
    expect(vellumText({ translations: { vellum: { addAfter: 'Add After' } } }, 'addAfter')).toBe(
      'Add After',
    )
    expect(vellumText({ translations: { general: {} } }, 'addAfter')).toBeUndefined()
  })
})

describe('dragText', () => {
  test("Payload's own text where it has one, else Vellum's: Payload 3 lacks general:dragToMove", () => {
    expect(dragText({ translations: { general: { dragToMove: 'Drag to move' } } })).toBe('Drag to move')
    expect(dragText({ translations: { general: {}, vellum: { dragToMove: 'Zum Verschieben ziehen' } } })).toBe(
      'Zum Verschieben ziehen',
    )
    // A language Vellum has no texts in, on Payload 3.
    expect(dragText({ translations: { general: {} } })).toBe('Drag to move')
  })
})

describe('labels', () => {
  const english = { fallbackLanguage: 'en', language: 'en' }
  const label = (path: string, blockType = 'cards') =>
    formatCrumbs(
      resolvePath(payload.collections.pages.config.fields as unknown as ClientField[], path, {
        blocksMap: {},
        getBlockType: () => blockType,
        rootSchemaPath: 'pages',
      })!.crumbs,
      english,
    )

  test('name the field and the rows, groups and named tabs it sits in, as the form does', () => {
    expect(label('title')).toBe('Title')
    expect(label('meta.description')).toBe('SEO › Description')
    expect(label('layout.0.heading', 'hero')).toBe('Hero › Heading')
    expect(label('layout.2.items.1.title')).toBe('Card › Item 02 › Title')
    expect(label('layout.2.footer.note')).toBe('Card › Footer › Note')
  })

  test('collapsibles, rows and unnamed tabs are not steps', () => {
    expect(label('layout.0.ctaLabel', 'hero')).toBe('Hero › Cta Label')
  })

  test('a row path names the row', () => {
    expect(label('layout.0', 'hero')).toBe('Hero')
    expect(label('layout.2.items.1')).toBe('Card › Item 02')
  })

  test('keep the last three steps', () => {
    expect(
      formatCrumbs(
        [{ label: 'Section' }, { label: 'Column', rowIndex: 0 }, { label: 'Card' }, { label: 'Title' }],
        english,
      ),
    ).toBe('Column 01 › Card › Title')
  })

  test('translate into the admin language, else its fallback, else the first one', () => {
    const heading = { de: 'Überschrift', en: 'Heading' }
    expect(translateLabel(heading, { fallbackLanguage: 'en', language: 'de' })).toBe('Überschrift')
    expect(translateLabel(heading, { fallbackLanguage: 'en', language: 'fr' })).toBe('Heading')
    expect(translateLabel({ de: 'Überschrift' }, english)).toBe('Überschrift')
    expect(translateLabel(undefined, english)).toBe('')
  })
})

describe('resolvePath: read-only, as the form decides it', () => {
  const allowed = { create: true, read: true, update: true, validate: true } as const
  const readOnly = (
    path: string,
    permissions?: SanitizedFieldsPermissions,
    fields = payload.collections.pages.config.fields as unknown as ClientField[],
  ) =>
    resolvePath(fields, path, {
      blocksMap: {},
      getBlockType: () => 'hero',
      permissions,
      rootSchemaPath: 'pages',
    })?.readOnly

  test('everything may be updated without permissions, or with all of them', () => {
    expect(readOnly('slug')).toBe(false)
    expect(readOnly('layout.0.heading', true)).toBe(false)
  })

  test('a field without update access is read-only', () => {
    const permissions = { slug: { create: true, read: true }, title: true } as unknown as SanitizedFieldsPermissions
    expect(readOnly('slug', permissions)).toBe(true)
    expect(readOnly('title', permissions)).toBe(false)
  })

  test('block rows hand on the permissions of their block', () => {
    const permissions = {
      layout: { ...allowed, blocks: { hero: { fields: { heading: true, intro: { read: true } } } } },
    } as unknown as SanitizedFieldsPermissions
    expect(readOnly('layout.0.heading', permissions)).toBe(false)
    expect(readOnly('layout.0.intro', permissions)).toBe(true)
    expect(readOnly('layout.0.ctaLabel', permissions)).toBe(true)
    expect(readOnly('layout.0.heading', { layout: { ...allowed, blocks: { hero: true } } } as never)).toBe(
      false,
    )
  })

  test('named tabs hand on their own permissions', () => {
    const permissions = {
      meta: { ...allowed, fields: { description: { read: true } } },
    } as unknown as SanitizedFieldsPermissions
    expect(readOnly('meta.description', permissions)).toBe(true)
  })

  test('admin.readOnly holds for the fields inside, unless one says readOnly: false', () => {
    const fields = [
      {
        name: 'group',
        type: 'group',
        admin: { readOnly: true },
        fields: [
          { name: 'locked', type: 'text' },
          { name: 'open', type: 'text', admin: { readOnly: false } },
        ],
      },
    ] as unknown as ClientField[]
    expect(readOnly('group.locked', undefined, fields)).toBe(true)
    expect(readOnly('group.open', undefined, fields)).toBe(false)
  })
})

describe('caretRange', () => {
  // The page's text and the field's, whitespace left out on both sides.
  const text = 'Firstparagraph.Secondparagraph,withPayload’sLexical.'
  const at = (index: number) => ({ end: index, start: index })

  test('the cursor goes where the text around the click is', () => {
    expect(caretRange(text, { after: 'xical.', before: 'withPayload’sLe', forward: false })).toEqual(
      at(text.indexOf('xical.')),
    )
    expect(caretRange(text, { after: 'First', before: '', forward: true })).toEqual(at(0))
    expect(caretRange(text, { after: '', before: 'Lexical.', forward: false })).toEqual(
      at(text.length),
    )
  })

  test('the page may show less or more around it than the field', () => {
    // The page adds a heading anchor and leaves the last sentence out.
    expect(
      caretRange(text, { after: 'graph,with#', before: '#Secondpara', forward: false }),
    ).toEqual(at(text.indexOf('graph,with')))
  })

  test('the same text twice: the place whose surroundings match more wins', () => {
    expect(caretRange('abcXdefabcYdef', { after: 'def', before: 'abcY', forward: false })).toEqual(
      at(11),
    )
    expect(caretRange('abcXdefabcYdef', { after: 'Ydef', before: 'abc', forward: true })).toEqual(
      at(10),
    )
  })

  test('too little in common, or no text: no place', () => {
    expect(caretRange(text, { after: 'something', before: 'entirelyelse', forward: true })).toBe(
      null,
    )
    expect(caretRange('', { after: 'a', before: '', forward: true })).toBe(null)
  })

  test('a selection is selected where the same text shows', () => {
    const start = text.indexOf('Second')
    expect(
      caretRange(text, { after: ',with', before: 'paragraph.', forward: true, selected: 'Secondparagraph' }),
    ).toEqual({ end: start + 'Secondparagraph'.length, start })
    // The same word twice: the surroundings decide.
    expect(
      caretRange(text, { after: '.Second', before: 'First', forward: true, selected: 'paragraph' }),
    ).toEqual({ end: 'Firstparagraph'.length, start: 'First'.length })
  })

  test('a selection the field shows otherwise: the cursor goes to its start', () => {
    expect(
      caretRange(text, { after: ',with', before: 'paragraph.', forward: true, selected: 'Secondchapter' }),
    ).toEqual(at(text.indexOf('Second')))
  })
})

describe('typingOnPage', () => {
  const field = (path: string, blockType = 'hero') =>
    resolvePath(payload.collections.pages.config.fields as unknown as ClientField[], path, {
      blocksMap: {},
      getBlockType: () => blockType,
      rootSchemaPath: 'pages',
    })!.fields[0]

  test('text fields are typed on one line, textareas on several', () => {
    expect(typingOnPage(field('layout.0.heading'), 'Hello', ['Hello'])).toEqual({
      multiline: false,
      text: 0,
    })
    expect(typingOnPage(field('layout.0.intro'), 'Hi\nthere', ['Hi\nthere'])).toEqual({
      multiline: true,
      text: 0,
    })
  })

  test('an empty value matches an empty text node', () => {
    expect(typingOnPage(field('layout.0.intro'), undefined, [''])).toEqual({ multiline: true, text: 0 })
    expect(typingOnPage(field('layout.0.intro'), null, [''])).toEqual({ multiline: true, text: 0 })
  })

  test('a decorated value: the text node that shows it', () => {
    expect(typingOnPage(field('layout.0.ctaLabel'), 'Start', ['Start', ' →'])).toEqual({
      multiline: false,
      text: 0,
    })
    expect(typingOnPage(field('layout.0.ctaLabel'), 'Start', ['→ ', 'Start'])).toEqual({
      multiline: false,
      text: 1,
    })
  })

  test('only when exactly one text node shows exactly the value', () => {
    expect(typingOnPage(field('layout.0.ctaLabel'), 'Start', ['Start →'])).toBeNull()
    expect(typingOnPage(field('layout.0.ctaLabel'), 'Start', ['Start', ' or ', 'Start'])).toBeNull()
    expect(typingOnPage(field('layout.0.heading'), 'Hello', undefined)).toBeNull()
  })

  test('not other field types, read-only fields or texts with many values', () => {
    expect(typingOnPage(field('layout.1.richText', 'content'), 'x', ['x'])).toBeNull()
    const text = field('title')
    expect(typingOnPage({ ...text, admin: { readOnly: true } } as ClientField, 'x', ['x'])).toBeNull()
    expect(typingOnPage({ ...text, hasMany: true } as ClientField, 'x', ['x'])).toBeNull()
  })
})

describe('patches', () => {
  const data = {
    layout: [{ heading: 'Hello' }, { items: [{ title: 'First' }, { price: 4.5 }] }],
    title: 'Page',
  }

  test('valueAt follows data paths through rows', () => {
    expect(valueAt(data, 'title')).toBe('Page')
    expect(valueAt(data, 'layout.1.items.0.title')).toBe('First')
    expect(valueAt(data, 'layout.3.heading')).toBeUndefined()
    expect(valueAt(data, 'title.more')).toBeUndefined()
  })

  test('asText reads strings and numbers; empty values as empty text', () => {
    expect(asText('Hello')).toBe('Hello')
    expect(asText(4.5)).toBe('4.5')
    expect(asText(null)).toBe('')
    expect(asText(undefined)).toBe('')
    expect(asText({ root: {} })).toBeUndefined()
    expect(asText(true)).toBeUndefined()
  })

  test('sameRows: the rows on the way to a value are the same rows', () => {
    const before = { layout: [{ id: 'a', heading: 'A' }, { id: 'b', items: [{ id: 'x' }] }] }
    const typed = { layout: [{ id: 'a', heading: 'A!' }, { id: 'b', items: [{ id: 'x' }] }] }
    const moved = { layout: [{ id: 'b', items: [{ id: 'x' }] }, { id: 'a', heading: 'A' }] }
    expect(sameRows(before, typed, 'layout.0.heading')).toBe(true)
    expect(sameRows(before, moved, 'layout.0.heading')).toBe(false)
    expect(sameRows(before, moved, 'layout.1.items.0.title')).toBe(false)
    expect(sameRows(before, { title: 'Page' }, 'title')).toBe(true)
  })
})

describe('rowActions', () => {
  type List = Parameters<typeof rowActions>[0]['list']
  const actions = (
    rowIndex: number,
    { field = {}, loading = false, readOnly = false, rowCount = 3 } = {},
  ) =>
    rowActions({
      list: {
        field: { name: 'layout', type: 'blocks', blocks: [], ...field },
        path: 'layout',
        schemaPath: 'pages.layout',
      } as unknown as List,
      loading,
      readOnly,
      rowCount,
      rowIndex,
    })

  test("offers what Payload's row menu offers: no moving past either end", () => {
    expect(actions(0)).toEqual(['moveDown', 'add', 'duplicate', 'remove'])
    expect(actions(1)).toEqual(['moveUp', 'moveDown', 'add', 'duplicate', 'remove'])
    expect(actions(2)).toEqual(['moveUp', 'add', 'duplicate', 'remove'])
  })

  test('no moving when not sortable, no adding or duplicating at maxRows', () => {
    expect(actions(1, { field: { admin: { isSortable: false } } })).toEqual(['add', 'duplicate', 'remove'])
    expect(actions(1, { field: { maxRows: 3 } })).toEqual(['moveUp', 'moveDown', 'remove'])
  })

  test('nothing for a read-only field, a row the form no longer has, or while a row loads', () => {
    expect(actions(1, { readOnly: true })).toEqual([])
    expect(actions(2, { rowCount: 2 })).toEqual([])
    expect(actions(1, { loading: true })).toEqual([])
  })
})

describe('dragging rows', () => {
  const box = (left: number, top: number, width: number, height: number) => ({
    bottom: top + height,
    left,
    right: left + width,
    top,
  })
  // Three blocks one below the other, 100, 200 and 50 px tall, 20 px apart.
  const blocks = [box(0, 0, 300, 100), box(0, 120, 300, 200), box(0, 340, 300, 50)]
  // Two cards side by side, then one on the next line.
  const cards = [box(0, 0, 100, 100), box(120, 0, 100, 100), box(0, 120, 100, 100)]

  test('down a list a row passes another once its leading edge passes the middle', () => {
    // Going down by its bottom: the second block's middle is at 220.
    expect(placeFor(blocks, 0, { x: 0, y: 110 })).toBe(0)
    expect(placeFor(blocks, 0, { x: 0, y: 130 })).toBe(1)
    expect(placeFor(blocks, 0, { x: 0, y: 300 })).toBe(2)
    // Going up by its top.
    expect(placeFor(blocks, 2, { x: 0, y: -100 })).toBe(2)
    expect(placeFor(blocks, 2, { x: 0, y: -130 })).toBe(1)
    expect(placeFor(blocks, 2, { x: 0, y: -300 })).toBe(0)
    // Sideways it stays.
    expect(placeFor(blocks, 1, { x: 500, y: 0 })).toBe(1)
  })

  test('across a row takes the place whose middle is nearest its own', () => {
    expect(placeFor(cards, 0, { x: 50, y: 0 })).toBe(0)
    expect(placeFor(cards, 0, { x: 70, y: 0 })).toBe(1)
    expect(placeFor(cards, 0, { x: 0, y: 80 })).toBe(2)
    expect(placeFor(cards, 2, { x: 120, y: -120 })).toBe(1)
  })

  test('down a list the rows are stacked again, each its own height, keeping the gaps', () => {
    // The first block last: the others move up by its height and gap.
    expect(shiftsFor(blocks, 0, 2)).toEqual([
      { x: 0, y: 290 },
      { x: 0, y: -120 },
      { x: 0, y: -120 },
    ])
    expect(shiftsFor(blocks, 2, 0)).toEqual([
      { x: 0, y: 70 },
      { x: 0, y: 70 },
      { x: 0, y: -340 },
    ])
    expect(shiftsFor(blocks, 1, 1)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ])
  })

  test('across each row takes the box of the place it gets', () => {
    expect(shiftsFor(cards, 0, 2)).toEqual([
      { x: 0, y: 120 },
      { x: -120, y: 0 },
      { x: 120, y: -120 },
    ])
  })

  test('the dragged row stays within its list', () => {
    const bounds = box(0, 0, 220, 220)
    expect(within(cards[0], { x: 500, y: -30 }, bounds)).toEqual({ x: 120, y: 0 })
    expect(within(cards[1], { x: -30, y: 50 }, bounds)).toEqual({ x: -30, y: 50 })
    expect(within(cards[1], { x: -300, y: 500 }, bounds)).toEqual({ x: -120, y: 120 })
  })

  test("a shift adds to the site's own translate", () => {
    expect(translateParts('none')).toEqual(['0px', '0px'])
    expect(translateParts('10px')).toEqual(['10px', '0px'])
    expect(translateParts('calc(50% + 4px) -2px 1px')).toEqual(['calc(50% + 4px)', '-2px', '1px'])
  })

  test('a row may be dragged where it may move, to another row of the list', () => {
    const movable = ['moveUp', 'moveDown', 'remove'] as const
    expect(canMoveTo({ actions: [...movable], rowCount: 3, rowIndex: 1, to: 0 })).toBe(true)
    expect(canMoveTo({ actions: [...movable], rowCount: 3, rowIndex: 1, to: 1 })).toBe(false)
    expect(canMoveTo({ actions: [...movable], rowCount: 3, rowIndex: 1, to: 3 })).toBe(false)
    expect(canMoveTo({ actions: [...movable], rowCount: 3, rowIndex: 1, to: 0.5 })).toBe(false)
    expect(canMoveTo({ actions: ['add', 'remove'], rowCount: 3, rowIndex: 1, to: 0 })).toBe(false)
  })
})

describe('resolvePath: rows', () => {
  test('a row path names the field that holds the row, at its schema path', () => {
    const fields = payload.collections.pages.config.fields as unknown as ClientField[]
    const resolve = (path: string) =>
      resolvePath(fields, path, {
        blocksMap: {},
        getBlockType: () => 'cards',
        rootSchemaPath: 'pages',
      })
    // The blocks sit in an unnamed tab: a step of the schema path, not of the data path.
    expect(resolve('layout.2')?.list).toMatchObject({
      field: { name: 'layout', type: 'blocks' },
      path: 'layout',
      schemaPath: 'pages._index-2-0.layout',
    })
    expect(resolve('layout.2.items.1')?.list).toMatchObject({
      field: { name: 'items', type: 'array' },
      path: 'layout.2.items',
    })
    expect(resolve('layout.2.heading')?.list).toBeUndefined()
  })
})

describe('pageContent', () => {
  const fields = () => payload.collections.pages.config.fields as unknown as ClientField[]
  const options = {
    blocksMap: {},
    isShown: () => true,
    titleOf: (slug: string) =>
      (payload.collections as Record<string, { config: { admin: { useAsTitle?: string } } }>)[slug]
        ?.config.admin.useAsTitle,
  }
  const unmarkedPage = async () => {
    const { docs } = await payload.find({
      collection: 'pages',
      depth: 1,
      draft: true,
      overrideAccess: true,
      where: { slug: { equals: 'found-by-content' } },
    })
    return docs[0] as unknown as Record<string, unknown>
  }

  test('what a page shows: its rows, texts, file names, related titles and rich text', async () => {
    const content = pageContent(fields(), await unmarkedPage(), options)
    expect(content.rows).toEqual([
      'layout.0',
      'layout.1',
      'layout.1.members.0',
      'layout.1.members.1',
      'layout.2',
      'layout.3',
      'layout.3.items.0',
      'layout.3.items.1',
    ])
    expect(content.fields).toEqual([
      { kind: 'text', path: 'title', texts: ['Found by content'] },
      { kind: 'text', path: 'slug', texts: ['found-by-content'] },
      { kind: 'text', path: 'layout.0.heading', texts: ['A page without attributes'] },
      {
        kind: 'text',
        path: 'layout.0.intro',
        texts: ['Vellum finds its blocks and fields by what they show.'],
      },
      { files: ['lagoon.png'], kind: 'upload', path: 'layout.0.image' },
      { kind: 'relationship', path: 'layout.0.author', texts: ['Grace Hopper'] },
      { kind: 'text', path: 'layout.0.ctaLabel', texts: ['Try it'] },
      { kind: 'text', path: 'layout.1.heading', texts: ['The team'] },
      { kind: 'text', path: 'layout.1.members.0.name', texts: ['Katherine Johnson'] },
      { kind: 'text', path: 'layout.1.members.0.role', texts: ['Mathematician'] },
      { files: ['sunrise.png'], kind: 'upload', path: 'layout.1.members.0.photo' },
      { kind: 'text', path: 'layout.1.members.1.name', texts: ['Dorothy Vaughan'] },
      { kind: 'text', path: 'layout.1.members.1.role', texts: ['Programmer'] },
      { files: ['lagoon.png'], kind: 'upload', path: 'layout.1.members.1.photo' },
      {
        files: ['sunrise.png'],
        kind: 'richText',
        path: 'layout.2.richText',
        texts: ['Rich text is found by its text runs.', 'And by its images.'],
      },
      { kind: 'text', path: 'layout.3.items.0.title', texts: ['What does Vellum edit?'] },
      {
        kind: 'text',
        path: 'layout.3.items.0.body',
        texts: ['The blocks and fields of the open document.'],
      },
      { kind: 'text', path: 'layout.3.items.1.title', texts: ['Where are edits saved?'] },
      { kind: 'text', path: 'layout.3.items.1.body', texts: ['Through Payload’s form, with autosave.'] },
    ])
  })

  test('leaves out what the form hides: failing conditions, hidden and disabled fields', async () => {
    const hidden = ['layout.0.intro', 'layout.1.members', 'meta']
    const content = pageContent(
      [
        ...fields(),
        { name: 'secret', type: 'text', admin: { hidden: true } },
        { name: 'internal', type: 'text', admin: { disabled: true } },
      ] as ClientField[],
      { ...(await unmarkedPage()), internal: 'Internal note', meta: { description: 'SEO' }, secret: 'Hidden value' },
      { ...options, isShown: (path) => !hidden.includes(path) },
    )
    const paths = content.fields.map((field) => field.path)
    expect(paths).not.toContain('layout.0.intro')
    expect(paths).not.toContain('meta.description')
    expect(paths).not.toContain('secret')
    expect(paths).not.toContain('internal')
    // A hidden array's rows are left out with it.
    expect(content.rows).toEqual(['layout.0', 'layout.1', 'layout.2', 'layout.3', 'layout.3.items.0', 'layout.3.items.1'])
    expect(paths).not.toContain('layout.1.members.0.name')
    expect(paths).toContain('layout.1.heading')
  })

  test('groups add a step, unnamed groups, rows and unnamed tabs none; uploads and relationships in all shapes', () => {
    const content = pageContent(
      [
        { name: 'hero', type: 'group', fields: [{ name: 'heading', type: 'text' }] },
        { type: 'group', fields: [{ name: 'kicker', type: 'text' }], label: 'Look' },
        { type: 'row', fields: [{ name: 'tags', type: 'text', hasMany: true }] },
        { name: 'gallery', type: 'upload', hasMany: true, relationTo: 'media' },
        { name: 'related', type: 'relationship', relationTo: ['authors', 'pages'] },
      ] as ClientField[],
      {
        gallery: [{ filename: 'a.png', sizes: { thumbnail: { filename: 'a-300x200.png' } } }, 'not-loaded'],
        hero: { heading: 'Welcome' },
        kicker: 'New',
        related: { relationTo: 'authors', value: { name: 'Ada Lovelace' } },
        tags: ['one', ' '],
      },
      options,
    )
    expect(content.fields).toEqual([
      { kind: 'text', path: 'hero.heading', texts: ['Welcome'] },
      { kind: 'text', path: 'kicker', texts: ['New'] },
      { kind: 'text', path: 'tags', texts: ['one'] },
      { files: ['a.png', 'a-300x200.png'], kind: 'upload', path: 'gallery' },
      { kind: 'relationship', path: 'related', texts: ['Ada Lovelace'] },
    ])
  })

  test("rich text: text runs, its blocks' labels and rich text, images", () => {
    const text = (value: string) => ({ type: 'text', text: value })
    expect(
      lexicalContent({
        root: {
          children: [
            { type: 'paragraph', children: [text('Hello '), { type: 'link', children: [text('world')] }] },
            {
              type: 'block',
              fields: {
                blockType: 'buttons',
                buttons: [{ link: { label: 'Read more', url: '/more' } }],
                note: { root: { children: [{ type: 'paragraph', children: [text('Inside')] }] } },
              },
            },
            { type: 'upload', value: { filename: 'photo.jpg' } },
            { type: 'paragraph', children: [text('  ')] },
          ],
        },
      }),
    ).toEqual({ files: ['photo.jpg'], texts: ['Hello ', 'world', 'Read more', 'Inside'] })
    expect(lexicalContent(null)).toEqual({ files: [], texts: [] })
  })
})

describe('blocksOf', () => {
  test("a field's own blocks, and those referenced by slug: in `blocks` (Payload 4) or `blockReferences` (Payload 3)", () => {
    const hero = { slug: 'hero', fields: [] }
    const quote = { slug: 'quote', fields: [] }
    const card = { slug: 'card', fields: [] }
    const blocksMap = { hero, quote } as unknown as Record<string, ClientBlock>
    const field = (blocks: unknown[], blockReferences?: unknown[]) =>
      ({ name: 'layout', type: 'blocks', blockReferences, blocks }) as unknown as BlocksFieldClient
    expect(blocksOf(field([card, 'hero']), blocksMap)).toEqual([card, hero])
    expect(blocksOf(field([], ['hero', 'quote', 'missing']), blocksMap)).toEqual([hero, quote])
    // Payload 3 leaves `blocks` out where a field only references blocks.
    expect(blocksOf(field(undefined as unknown as [], ['hero']), blocksMap)).toEqual([hero])
  })
})
