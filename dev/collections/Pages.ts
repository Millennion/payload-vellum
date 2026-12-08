import type { Block, CollectionConfig } from 'payload'

import { BlocksFeature, lexicalEditor } from '@payloadcms/richtext-lexical'

const Hero: Block = {
  slug: 'hero',
  fields: [
    { name: 'heading', type: 'text', required: true },
    { name: 'intro', type: 'textarea' },
    { name: 'image', type: 'upload', relationTo: 'media' },
    { name: 'author', type: 'relationship', relationTo: 'authors' },
    {
      name: 'publishedOn',
      type: 'date',
      admin: { date: { pickerAppearance: 'dayOnly' } },
    },
    {
      type: 'collapsible',
      admin: { initCollapsed: true },
      fields: [{ name: 'ctaLabel', type: 'text' }],
      label: 'Call to action',
    },
  ],
}

/** A block inside rich text: Lexical keeps its fields in the rich text's value. */
const Callout: Block = {
  slug: 'callout',
  fields: [{ name: 'text', type: 'text' }],
}

const Content: Block = {
  slug: 'content',
  fields: [
    {
      name: 'richText',
      type: 'richText',
      // Lexical's defaults include images (uploads); blocks come on top.
      editor: lexicalEditor({
        features: ({ defaultFeatures }) => [...defaultFeatures, BlocksFeature({ blocks: [Callout] })],
      }),
    },
  ],
}

const Cards: Block = {
  slug: 'cards',
  fields: [
    {
      type: 'tabs',
      tabs: [
        {
          fields: [
            { name: 'heading', type: 'text' },
            {
              name: 'items',
              type: 'array',
              fields: [
                {
                  type: 'row',
                  fields: [
                    { name: 'title', type: 'text' },
                    { name: 'tone', type: 'select', options: ['light', 'dark'] },
                  ],
                },
                { name: 'text', type: 'textarea' },
              ],
            },
          ],
          label: 'Cards',
        },
        {
          name: 'footer',
          fields: [{ name: 'note', type: 'text' }],
          label: 'Footer',
        },
      ],
    },
  ],
}

/** People with a photo each: an array of rows with texts and an upload. */
const Team: Block = {
  slug: 'team',
  fields: [
    { name: 'heading', type: 'text' },
    {
      name: 'members',
      type: 'array',
      fields: [
        { name: 'name', type: 'text' },
        { name: 'role', type: 'text' },
        { name: 'photo', type: 'upload', relationTo: 'media' },
      ],
    },
  ],
}

/**
 * Questions that open one at a time: each title sits in the button that
 * opens its item, and a closed item's text isn't on the page.
 */
const Accordion: Block = {
  slug: 'accordion',
  fields: [
    {
      name: 'items',
      type: 'array',
      fields: [
        { name: 'title', type: 'text' },
        { name: 'body', type: 'textarea' },
      ],
    },
  ],
}

/**
 * Shaped like a typical site's pages: the blocks sit in an unnamed tab, rows
 * start collapsed, rich text lives inside a block and an array uses a row.
 * Inside blocks: a collapsed collapsible (hero) and tabs, one named (cards).
 * The hero has an image, an author and a date: an upload, a relationship
 * and a date picker. The rich text holds an image and a block of its own.
 * The slug can't be updated: field access says no. A page marked `unmarked`
 * renders without `data-vellum`: the overlay finds its blocks and fields by
 * their content.
 */
export const Pages: CollectionConfig = {
  slug: 'pages',
  admin: {
    livePreview: {
      url: ({ data }) => (data?.id ? `/preview/pages/${data.id}` : null),
    },
    useAsTitle: 'title',
  },
  fields: [
    { name: 'title', type: 'text', required: true },
    { name: 'slug', type: 'text', access: { update: () => false } },
    {
      type: 'tabs',
      tabs: [
        {
          fields: [
            {
              name: 'layout',
              type: 'blocks',
              admin: { initCollapsed: true },
              blocks: [Hero, Content, Cards, Team, Accordion],
            },
          ],
          label: 'Content',
        },
        {
          name: 'meta',
          fields: [{ name: 'description', type: 'textarea' }],
          label: 'SEO',
        },
      ],
    },
    {
      name: 'unmarked',
      type: 'checkbox',
      admin: {
        description: 'The preview finds blocks and fields by their content.',
        position: 'sidebar',
      },
      label: 'Render without data-vellum',
    },
  ],
  versions: {
    drafts: {
      autosave: { interval: 100 },
    },
  },
}
