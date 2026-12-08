import type { Payload } from 'payload'

import { randomBytes } from 'crypto'
import { existsSync, readdirSync, rmSync } from 'fs'
import path from 'path'
import { crc32, deflateSync } from 'zlib'

import type { Page } from './payload-types.js'

import { devUser } from './helpers/credentials.js'
import { mediaDir } from './helpers/mediaDir.js'

/**
 * Deletes files a seed image left from an earlier start: the in-memory
 * database forgets them, and Payload would number each new copy.
 */
const removeStaleFiles = (name: string) => {
  if (!existsSync(mediaDir)) {
    return
  }
  const stale = new RegExp(`^${name}(-\\d+)?\\.png$`)
  for (const file of readdirSync(mediaDir, { withFileTypes: true })) {
    if (file.isFile() && stale.test(file.name)) {
      rmSync(path.join(mediaDir, file.name))
    }
  }
}

/** A PNG of one colour, made without an image library. */
const solidPNG = (width: number, height: number, [red, green, blue]: [number, number, number]) => {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8) // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(width).fill([red, green, blue]).flat())])
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Creates a seed document once, found by a field's value. */
const seedOnce = async <T extends { id: number | string }>(
  find: () => Promise<{ docs: T[] }>,
  create: () => Promise<T>,
): Promise<T> => (await find()).docs[0] ?? (await create())

/** An id as Payload gives rich text's uploads and blocks. */
const nodeID = () => randomBytes(12).toString('hex')

const paragraph = (text: string) => ({
  type: 'paragraph',
  children: [{ type: 'text', detail: 0, format: 0, mode: 'normal', style: '', text, version: 1 }],
  direction: 'ltr',
  format: '',
  indent: 0,
  textFormat: 0,
  textStyle: '',
  version: 1,
})

/** An image inside rich text. */
const upload = (id: number | string) => ({
  id: nodeID(),
  type: 'upload',
  fields: {},
  format: '',
  relationTo: 'media',
  value: id,
  version: 3,
})

/** A block inside rich text, with its fields. */
const block = (blockType: string, fields: Record<string, unknown>) => ({
  type: 'block',
  fields: { id: nodeID(), blockName: '', blockType, ...fields },
  format: '',
  version: 2,
})

type RichText = NonNullable<
  Extract<NonNullable<Page['layout']>[number], { blockType: 'content' }>['richText']
>

/** Rich text from the nodes above, typed as Payload generates it. */
const richText = (...children: object[]) =>
  ({
    root: { type: 'root', children, direction: 'ltr', format: '', indent: 0, version: 1 },
  }) as unknown as RichText

export const seed = async (payload: Payload) => {
  const { totalDocs: users } = await payload.count({
    collection: 'users',
    overrideAccess: true,
    where: { email: { equals: devUser.email } },
  })
  if (!users) {
    await payload.create({ collection: 'users', data: devUser, overrideAccess: true })
  }

  const image = (name: string, colour: [number, number, number]) =>
    seedOnce(
      () => payload.find({ collection: 'media', overrideAccess: true, where: { filename: { like: name } } }),
      () => {
        removeStaleFiles(name)
        const data = solidPNG(640, 320, colour)
        return payload.create({
          collection: 'media',
          data: {},
          file: { name: `${name}.png`, data, mimetype: 'image/png', size: data.length },
          overrideAccess: true,
        })
      },
    )
  const author = (name: string) =>
    seedOnce(
      () => payload.find({ collection: 'authors', overrideAccess: true, where: { name: { equals: name } } }),
      () => payload.create({ collection: 'authors', data: { name }, overrideAccess: true }),
    )
  const sunrise = await image('sunrise', [244, 162, 97])
  const lagoon = await image('lagoon', [42, 157, 143])
  const ada = await author('Ada Lovelace')
  const grace = await author('Grace Hopper')

  const page = (slug: string, create: () => Promise<Page>) =>
    seedOnce(
      () =>
        payload.find({
          collection: 'pages',
          draft: true,
          overrideAccess: true,
          where: { slug: { equals: slug } },
        }),
      create,
    )

  await page('vellum-dev-page', () =>
    payload.create({
      collection: 'pages',
      data: {
        slug: 'vellum-dev-page',
        _status: 'published',
        layout: [
          {
            author: ada.id,
            blockType: 'hero',
            ctaLabel: 'Start editing',
            heading: 'Edit the page you see',
            image: sunrise.id,
            intro: 'Click any outlined element to edit it with Payload’s own fields.',
            publishedOn: '2026-12-01T12:00:00.000Z',
          },
          {
            blockType: 'content',
            richText: richText(
              paragraph('Rich text renders with Payload’s Lexical converter.'),
              paragraph('A click on it opens the Lexical editor in the form.'),
              upload(lagoon.id),
              block('callout', { text: 'A block inside rich text.' }),
            ),
          },
          {
            blockType: 'cards',
            footer: { note: 'A named tab inside a block adds a path segment.' },
            heading: 'Cards with an array',
            items: [
              { text: 'Array rows are paths too.', title: 'First card', tone: 'light' },
              { text: 'Unnamed rows add no path segment.', title: 'Second card', tone: 'dark' },
            ],
          },
        ],
        meta: { description: 'A page for developing Vellum.' },
        title: 'Vellum dev page',
      },
      overrideAccess: true,
    }),
  )

  // Rendered without data-vellum: the overlay finds its blocks and fields by
  // their content. An image shows in two blocks, as on real sites.
  await page('found-by-content', () =>
    payload.create({
      collection: 'pages',
      data: {
        slug: 'found-by-content',
        _status: 'published',
        layout: [
          {
            author: grace.id,
            blockType: 'hero',
            ctaLabel: 'Try it',
            heading: 'A page without attributes',
            image: lagoon.id,
            intro: 'Vellum finds its blocks and fields by what they show.',
          },
          {
            blockType: 'team',
            heading: 'The team',
            members: [
              { name: 'Katherine Johnson', photo: sunrise.id, role: 'Mathematician' },
              { name: 'Dorothy Vaughan', photo: lagoon.id, role: 'Programmer' },
            ],
          },
          {
            blockType: 'content',
            richText: richText(
              paragraph('Rich text is found by its text runs.'),
              paragraph('And by its images.'),
              upload(sunrise.id),
            ),
          },
          {
            blockType: 'accordion',
            items: [
              { body: 'The blocks and fields of the open document.', title: 'What does Vellum edit?' },
              { body: 'Through Payload’s form, with autosave.', title: 'Where are edits saved?' },
            ],
          },
        ],
        title: 'Found by content',
        unmarked: true,
      },
      overrideAccess: true,
    }),
  )
}
