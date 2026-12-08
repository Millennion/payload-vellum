/**
 * Content matching: finds the elements that render a document's rows and
 * fields by what they show, without attributes. The admin says what each
 * field shows (a text's value, a rich text's text runs and images, an
 * upload's file names, a related document's title); this finds it on the page.
 *
 * 1. Hits: text nodes that show a field's text exactly, else that contain it
 *    (a value with a space, or a long one; such hits never oppose a row);
 *    elements whose `src`, `srcset`, `href`, `poster` or `style` name a file.
 *    A hit counts for every field that shows that text or file.
 * 2. Rows, list by list from the outside in, each within its parent row. A hit
 *    supports a row if, of the parent row's fields, only the row's own show
 *    it, and opposes it if none of them do: text the six slides of a slider
 *    share tells one slide's columns apart inside that slide. A row is the
 *    largest element around most of its supporting hits that holds no
 *    opposing one. Rows without hits between two found ones take the elements
 *    between them, if their number fits: rows render in data order.
 * 3. Fields: their hits inside their outermost row and in no other row (a
 *    slide's title may show in the slider's tabs, outside the slide); fields
 *    outside any row, where the document's rows are (not in the menu). Where
 *    two fields claim an element, the one whose rows hold it more closely wins;
 *    else neither.
 *
 * Elements the project marked with `data-vellum` are taken as they are: their
 * rows aren't searched for, their fields neither, and nothing else is found
 * inside a marked field.
 *
 * Imports nothing: it runs on any frontend.
 */
import type { ContentField, PageContent } from '../protocol.js'

export type MatchInput = {
  /** The elements the project marked itself, with their paths. */
  marked?: [Element, string][]
} & PageContent

/** How a field was found: its text as a text node, inside a longer one, or its file. */
export type FieldHow = 'contains' | 'file' | 'text'

export type MatchResult = {
  /** Fields shown on the page whose elements couldn't be told apart from another field's. */
  ambiguous: string[]
  /** The fields found, not counting marked ones. */
  fields: Map<string, { elements: Element[]; how: FieldHow }>
  /** Every hit, for debugging. */
  hits: { element: Element; how: FieldHow; paths: Set<string> }[]
  /** The rows found, and the marked ones. */
  rows: Map<string, { element: Element; how: 'content' | 'marked' | 'order' }>
}

const IGNORED = new Set(['NOSCRIPT', 'SCRIPT', 'STYLE', 'TEMPLATE'])
const MIN_LENGTH = 2
/** A value found inside a longer text has a space, or is this long: `about` is a word too. */
const CONTAINS_MIN_LENGTH = 10
const FILE_ATTRIBUTES = ['src', 'srcset', 'href', 'poster', 'style']

/** Text as compared: soft hyphens and zero-width characters out, any run of spaces one space. */
export const normalize = (text: string): string =>
  text
    .normalize('NFC')
    .replace(/[\u00AD\u200B\u200C\u2060\uFEFF\u200D]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** URL-decodes the valid escapes, twice for URLs inside URLs (Next's image URLs). */
export const decodeEscapes = (value: string): string => {
  let text = value
  for (let round = 0; round < 2; round++) {
    text = text.replace(/(?:%[\da-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run)
      } catch {
        return run
      }
    })
  }
  return text
}

const under = (path: string, row: string) =>
  row === '' || path === row || path.startsWith(`${row}.`)

const listOf = (row: string) => row.slice(0, row.lastIndexOf('.'))
const indexOf = (row: string) => Number(row.slice(row.lastIndexOf('.') + 1))
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const lowestCommonAncestor = (elements: Element[]): Element | undefined => {
  let common: Element | null = elements[0] ?? null
  for (const element of elements.slice(1)) {
    while (common && !common.contains(element)) {
      common = common.parentElement
    }
  }
  return common ?? undefined
}

type Hit = {
  element: Element
  how: FieldHow
  /** Every field that shows this text or file. */
  paths: Set<string>
}

export const matchPage = (root: Element, input: MatchInput): MatchResult => {
  const rowSet = new Set(input.rows)
  const marked = input.marked ?? []
  /** The fields the project marked, with their elements. */
  const markedFields = marked.filter(([, path]) => !rowSet.has(path))
  const markedFieldPaths = new Set(markedFields.map(([, path]) => path))
  /** The row paths a path lies in, outermost first. */
  const rowsAround = (path: string) => {
    const steps = path.split('.')
    const around: string[] = []
    for (let index = 1; index < steps.length; index++) {
      const prefix = steps.slice(0, index).join('.')
      if (rowSet.has(prefix)) {
        around.push(prefix)
      }
    }
    return around
  }

  // Text nodes by their text.
  const texts = new Map<string, Text[]>()
  const allTexts: [Text, string][] = []
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!parent || IGNORED.has(parent.tagName)) {
      continue
    }
    const text = normalize((node as Text).data)
    if (text.length < MIN_LENGTH) {
      continue
    }
    allTexts.push([node as Text, text])
    const list = texts.get(text) ?? []
    list.push(node as Text)
    texts.set(text, list)
  }

  // Elements that name files, with the decoded attributes that name them.
  const referencing: [Element, string][] = []
  for (const element of root.querySelectorAll(FILE_ATTRIBUTES.map((name) => `[${name}]`).join(','))) {
    if (element.closest('script,style,noscript,template')) {
      continue
    }
    const value = FILE_ATTRIBUTES.map((name) => decodeEscapes(element.getAttribute(name) ?? '')).join(' ')
    const target = element.tagName === 'SOURCE' && element.parentElement ? element.parentElement : element
    referencing.push([target, value])
  }

  // 1. Hits. Units (a text, a file) shared by fields share one set of paths.
  const unitPaths = new Map<string, Set<string>>()
  const units = input.fields.map((field) => {
    const own: { file?: string; key: string; text?: string }[] = []
    for (const raw of field.texts ?? []) {
      const text = normalize(raw)
      if (text.length >= MIN_LENGTH) {
        own.push({ key: `text:${text}`, text })
      }
    }
    for (const file of field.files ?? []) {
      own.push({ file, key: `file:${file}` })
    }
    for (const { key } of own) {
      const paths = unitPaths.get(key) ?? new Set()
      paths.add(field.path)
      unitPaths.set(key, paths)
    }
    return own
  })
  const unitHits = new Map<string, { element: Element; how: FieldHow }[]>()
  const hitsOf = (unit: { file?: string; key: string; text?: string }, kind: ContentField['kind']) => {
    const cached = unitHits.get(`${kind === 'richText' ? 'exact' : 'any'}:${unit.key}`)
    if (cached) {
      return cached
    }
    const found: { element: Element; how: FieldHow }[] = []
    if (unit.text) {
      const exact = texts.get(unit.text)
      if (exact) {
        found.push(...exact.map((node) => ({ element: node.parentElement!, how: 'text' as const })))
      } else if (
        kind !== 'richText' &&
        (unit.text.includes(' ') || unit.text.length >= CONTAINS_MIN_LENGTH)
      ) {
        const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(unit.text)}($|[^\\p{L}\\p{N}])`, 'u')
        for (const [node, text] of allTexts) {
          if (text.length > unit.text.length && pattern.test(text)) {
            found.push({ element: node.parentElement!, how: 'contains' })
          }
        }
      }
    }
    if (unit.file) {
      const pattern = new RegExp(`(^|[/=])${escapeRegExp(unit.file)}($|[?&#\\s,"')])`)
      for (const [element, value] of referencing) {
        if (pattern.test(value)) {
          found.push({ element, how: 'file' })
        }
      }
    }
    unitHits.set(`${kind === 'richText' ? 'exact' : 'any'}:${unit.key}`, found)
    return found
  }
  const hits = new Map<string, Hit[]>()
  const allHits: Hit[] = []
  input.fields.forEach((field, index) => {
    const list = units[index].flatMap((unit) =>
      hitsOf(unit, field.kind).map((hit) => ({ ...hit, paths: unitPaths.get(unit.key)! })),
    )
    if (list.length) {
      hits.set(field.path, list)
      allHits.push(...list)
    }
  })

  /**
   * The largest element around most of `supporting` (within `scope`) that
   * holds none of `opposing`.
   */
  const region = (scope: Element, supporting: Element[], opposing: Element[]): Element | undefined => {
    const counts = new Map<Element, number>()
    // Every element that holds an opposing hit.
    const holding = new Set<Element>()
    for (const other of opposing) {
      for (let element: Element | null = other; element && !holding.has(element); element = element.parentElement) {
        holding.add(element)
      }
    }
    const blocked = (element: Element) => holding.has(element)
    for (const start of supporting) {
      if (start === scope || !scope.contains(start) || blocked(start)) {
        continue
      }
      let top = start
      while (top.parentElement && top.parentElement !== scope && !blocked(top.parentElement)) {
        top = top.parentElement
      }
      counts.set(top, (counts.get(top) ?? 0) + 1)
    }
    let best: Element | undefined
    let bestCount = 0
    for (const [element, count] of counts) {
      if (count > bestCount) {
        best = element
        bestCount = count
      }
    }
    return best
  }

  /** The hits within `scope` that support and oppose `owner`, among the fields under `parent`. */
  const sides = (owner: string, parent: string, scope: Element) => {
    const supporting: Element[] = []
    const opposing: Element[] = []
    for (const hit of allHits) {
      if (!scope.contains(hit.element)) {
        continue
      }
      const relevant = [...hit.paths].filter((path) => under(path, parent))
      if (!relevant.length) {
        continue
      }
      const mine = relevant.filter((path) => under(path, owner)).length
      if (mine === relevant.length) {
        supporting.push(hit.element)
      } else if (mine === 0 && hit.how !== 'contains') {
        // A value inside a longer text is too weak to keep a row out.
        opposing.push(hit.element)
      }
    }
    return { opposing, supporting }
  }

  // 2. Rows, list by list from the outside in. Marked rows are where they are.
  const rows: MatchResult['rows'] = new Map()
  for (const [element, path] of marked) {
    if (rowSet.has(path) && !rows.has(path)) {
      rows.set(path, { element, how: 'marked' })
    }
  }
  const lists = new Map<string, string[]>()
  for (const row of input.rows) {
    const list = lists.get(listOf(row)) ?? []
    list.push(row)
    lists.set(listOf(row), list)
  }
  const ordered = [...lists].sort(([a], [b]) => a.split('.').length - b.split('.').length)
  for (const [, listRows] of ordered) {
    listRows.sort((a, b) => indexOf(a) - indexOf(b))
    // A row doesn't take in a marked one, nor hits inside it.
    const markedRows = listRows.flatMap((row) =>
      rows.get(row)?.how === 'marked' ? [rows.get(row)!.element] : [],
    )
    const outsideMarked = (element: Element) => !markedRows.some((row) => row.contains(element))
    for (const row of listRows) {
      if (rows.has(row)) {
        continue
      }
      const parent = rowsAround(row).filter((around) => rows.has(around)).at(-1)
      const scope = parent ? rows.get(parent)!.element : root
      const { opposing, supporting } = sides(row, parent ?? '', scope)
      const element = region(scope, supporting.filter(outsideMarked), [...opposing, ...markedRows])
      if (element) {
        rows.set(row, { element, how: 'content' })
      }
    }
    // Rows follow each other in data order and don't nest: a row found by
    // content stays if it fits with the marked rows and those kept before it.
    const kept: [number, Element][] = listRows.flatMap((row) =>
      rows.get(row)?.how === 'marked' ? [[indexOf(row), rows.get(row)!.element]] : [],
    )
    for (const row of listRows) {
      const entry = rows.get(row)
      if (!entry || entry.how === 'marked') {
        continue
      }
      const index = indexOf(row)
      const fits = kept.every(([other, element]) => {
        const [first, second] = other < index ? [element, entry.element] : [entry.element, element]
        return (
          !first.contains(second) &&
          !second.contains(first) &&
          Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING)
        )
      })
      if (fits) {
        kept.push([index, entry.element])
      } else {
        rows.delete(row)
      }
    }
    // Rows without hits between two found ones, if the elements between them fit.
    const placed = listRows.filter((row) => rows.has(row))
    for (let index = 0; index + 1 < placed.length; index++) {
      const [from, to] = [placed[index], placed[index + 1]]
      const missing = indexOf(to) - indexOf(from) - 1
      const start = rows.get(from)!.element
      const end = rows.get(to)!.element
      if (missing === 0 || start.parentElement !== end.parentElement) {
        continue
      }
      const between: Element[] = []
      for (let sibling = start.nextElementSibling; sibling && sibling !== end; sibling = sibling.nextElementSibling) {
        between.push(sibling)
      }
      if (between.length === missing) {
        between.forEach((element, offset) =>
          rows.set(`${listOf(from)}.${indexOf(from) + offset + 1}`, { element, how: 'order' }),
        )
      }
    }
  }

  // 3. Fields: hits inside their outermost row and in no other row; claims settled by closeness.
  // Fields outside any row stay where the document's rows are: a header's
  // menu link that shows the page's title belongs to the menu.
  const placedRows = [...rows]
  const topRows = placedRows.filter(([row]) => !rowsAround(row).length).map(([, { element }]) => element)
  const area = (topRows.length > 1 ? lowestCommonAncestor(topRows) : topRows[0]) ?? root
  const claims = new Map<Element, { closeness: number; path: string }[]>()
  const fieldHits = new Map<string, Hit[]>()
  for (const [path, list] of hits) {
    if (markedFieldPaths.has(path)) {
      continue
    }
    const around = rowsAround(path).filter((row) => rows.has(row))
    const outer = around.length ? rows.get(around[0])!.element : area
    const kept = list.filter(
      (hit) =>
        outer.contains(hit.element) &&
        !placedRows.some(
          ([row, { element }]) =>
            !under(path, row) &&
            element.contains(hit.element) &&
            outer.contains(element) &&
            element !== outer,
        ) &&
        // Nothing else is found inside a field the project marked.
        !markedFields.some(([element, other]) => other !== path && element.contains(hit.element)),
    )
    fieldHits.set(path, kept)
    for (const hit of kept) {
      const closeness = around.filter((row) => rows.get(row)!.element.contains(hit.element)).length
      const list = claims.get(hit.element) ?? []
      if (!list.some((claim) => claim.path === path)) {
        list.push({ closeness, path })
      }
      claims.set(hit.element, list)
    }
  }
  const fields = new Map<string, { elements: Element[]; how: FieldHow }>()
  const ambiguous: string[] = []
  const rank: Record<FieldHow, number> = { contains: 1, file: 2, text: 2 }
  for (const field of input.fields) {
    if (markedFieldPaths.has(field.path)) {
      continue
    }
    const kept = (fieldHits.get(field.path) ?? []).filter((hit) => {
      const list = claims.get(hit.element)!
      const closest = Math.max(...list.map((claim) => claim.closeness))
      const winners = list.filter((claim) => claim.closeness === closest)
      return winners.length === 1 && winners[0].path === field.path
    })
    if (!kept.length) {
      if (hits.has(field.path)) {
        ambiguous.push(field.path)
      }
      continue
    }
    const how = kept.reduce<FieldHow>((best, hit) => (rank[hit.how] > rank[best] ? hit.how : best), kept[0].how)
    let elements = [...new Set(kept.map((hit) => hit.element))]
    if (field.kind === 'richText' && elements.length > 1) {
      // One element around the text runs: around most of them, where they spread.
      const parent = rowsAround(field.path).filter((row) => rows.has(row)).at(-1)
      const scope = parent ? rows.get(parent)!.element : root
      const { opposing } = sides(field.path, parent ?? '', scope)
      const cluster = region(scope, elements, opposing)
      const inside = cluster ? elements.filter((element) => cluster.contains(element)) : elements
      const common = lowestCommonAncestor(inside)
      elements = common ? [common] : []
    }
    fields.set(field.path, { elements, how })
  }

  return { ambiguous, fields, hits: allHits, rows }
}
