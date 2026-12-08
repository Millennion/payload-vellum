import type { DefaultNodeTypes, SerializedBlockNode } from '@payloadcms/richtext-lexical'
import type { JSXConvertersFunction } from '@payloadcms/richtext-lexical/react'

import config from '@payload-config'
import { RichText } from '@payloadcms/richtext-lexical/react'
import { headers } from 'next/headers.js'
import { notFound } from 'next/navigation.js'
import { getPayload } from 'payload'
import { blockAttributes, fieldAttributes } from 'payload-vellum/bindings'
import React from 'react'

import type { Page } from '../../../../../payload-types.js'

import { Accordion } from '../../Accordion.js'
import { PreviewOverlay } from '../../PreviewOverlay.js'

type LayoutBlock = NonNullable<Page['layout']>[number]

type NodeTypes =
  | DefaultNodeTypes
  | SerializedBlockNode<{ blockName?: null | string; blockType: 'callout'; text?: null | string }>

/** Rich text's own blocks, rendered by the page; Lexical renders the rest, images included. */
const converters: JSXConvertersFunction<NodeTypes> = ({ defaultConverters }) => ({
  ...defaultConverters,
  blocks: {
    callout: ({ node }) => (
      <aside style={{ background: '#f0f4ff', borderLeft: '4px solid #2f6fed', padding: '8px 16px' }}>
        {node.fields.text}
      </aside>
    ),
  },
})

const formatDate = (date: string) =>
  new Date(date).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
    year: 'numeric',
  })

/** A block of the page; with `marks`, its elements carry `data-vellum`. */
const Block = ({ block, marks, path }: { block: LayoutBlock; marks: boolean; path: string }) => {
  switch (block.blockType) {
    case 'accordion':
      return (
        <Accordion
          items={(block.items ?? []).map((item, index) => ({
            body: item.body,
            marks: {
              body: fieldAttributes(`${path}.items.${index}.body`, marks),
              row: blockAttributes(`${path}.items`, index, marks),
              title: fieldAttributes(`${path}.items.${index}.title`, marks),
            },
            title: item.title,
          }))}
        />
      )
    case 'cards':
      return (
        <>
          <h2 {...fieldAttributes(`${path}.heading`, marks)}>{block.heading}</h2>
          <ul style={{ display: 'grid', gap: 16, gridTemplateColumns: '1fr 1fr', padding: 0 }}>
            {block.items?.map((item, index) => (
              <li
                key={item.id ?? index}
                {...blockAttributes(`${path}.items`, index, marks)}
                style={{
                  background: item.tone === 'dark' ? '#222' : '#f3f3f3',
                  color: item.tone === 'dark' ? '#fff' : '#222',
                  listStyle: 'none',
                  padding: 16,
                }}
              >
                {/* Title and badge are siblings: React keeps the title as its own text node. The badge shows the tone. */}
                <h3 {...fieldAttributes(`${path}.items.${index}.title`, marks)}>
                  {item.title}
                  {item.tone === 'light' && (
                    <span aria-hidden="true" {...fieldAttributes(`${path}.items.${index}.tone`, marks)}>
                      {' '}
                      ☀
                    </span>
                  )}
                </h3>
                <p {...fieldAttributes(`${path}.items.${index}.text`, marks)}>{item.text}</p>
              </li>
            ))}
          </ul>
          {block.footer?.note && (
            <p {...fieldAttributes(`${path}.footer.note`, marks)} style={{ color: '#666', fontSize: 14 }}>
              {block.footer.note}
            </p>
          )}
        </>
      )
    case 'content':
      return block.richText ? (
        <div {...fieldAttributes(`${path}.richText`, marks)}>
          <RichText converters={converters} data={block.richText} />
        </div>
      ) : null
    case 'hero':
      return (
        <>
          <h2 {...fieldAttributes(`${path}.heading`, marks)} style={{ fontSize: 40, margin: 0 }}>
            {block.heading}
          </h2>
          {block.intro && <p {...fieldAttributes(`${path}.intro`, marks)}>{block.intro}</p>}
          {typeof block.image === 'object' && block.image?.url && (
            <img
              {...fieldAttributes(`${path}.image`, marks)}
              alt=""
              height={160}
              src={block.image.url}
              style={{ display: 'block', height: 160, objectFit: 'cover', width: '100%' }}
              width={640}
            />
          )}
          <p style={{ color: '#666', fontSize: 14 }}>
            {typeof block.author === 'object' && block.author && (
              <>
                By <span {...fieldAttributes(`${path}.author`, marks)}>{block.author.name}</span>
              </>
            )}
            {block.publishedOn && (
              <>
                {' · '}
                <time {...fieldAttributes(`${path}.publishedOn`, marks)} dateTime={block.publishedOn}>
                  {formatDate(block.publishedOn)}
                </time>
              </>
            )}
          </p>
          {block.ctaLabel && (
            <p>
              <strong {...fieldAttributes(`${path}.ctaLabel`, marks)}>{block.ctaLabel} →</strong>
            </p>
          )}
        </>
      )
    case 'team':
      return (
        <>
          <h2 {...fieldAttributes(`${path}.heading`, marks)}>{block.heading}</h2>
          <ul style={{ display: 'flex', gap: 16, padding: 0 }}>
            {block.members?.map((member, index) => (
              <li
                key={member.id ?? index}
                {...blockAttributes(`${path}.members`, index, marks)}
                style={{ flex: 1, listStyle: 'none' }}
              >
                {typeof member.photo === 'object' && member.photo?.url && (
                  <img
                    {...fieldAttributes(`${path}.members.${index}.photo`, marks)}
                    alt=""
                    height={80}
                    src={member.photo.url}
                    style={{ display: 'block', height: 80, objectFit: 'cover', width: '100%' }}
                    width={160}
                  />
                )}
                <h3 {...fieldAttributes(`${path}.members.${index}.name`, marks)}>{member.name}</h3>
                <p {...fieldAttributes(`${path}.members.${index}.role`, marks)}>{member.role}</p>
              </li>
            ))}
          </ul>
        </>
      )
  }
}

/** Draft preview of a page, for logged-in editors: Payload's live preview loads it. */
export default async function PreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  if (!user) {
    notFound()
  }
  const page = await payload
    .findByID({ id, collection: 'pages', depth: 1, draft: true, overrideAccess: false, user })
    .catch(() => null)
  if (!page) {
    notFound()
  }
  // Without marks, the overlay finds the page's blocks and fields by their content.
  const marks = !page.unmarked

  return (
    <main style={{ margin: '0 auto', maxWidth: 760, overflowWrap: 'anywhere', padding: 32 }}>
      <PreviewOverlay />
      <h1 {...fieldAttributes('title', marks)} style={{ color: '#888', fontSize: 14 }}>
        {page.title}
      </h1>
      {page.slug && (
        <p style={{ color: '#888', fontSize: 12 }}>
          Slug: <code {...fieldAttributes('slug', marks)}>{page.slug}</code>
        </p>
      )}
      {page.layout?.map((block, index) => (
        <section
          key={block.id ?? index}
          {...blockAttributes('layout', index, marks)}
          style={{ borderTop: '1px solid #eee', padding: '24px 0' }}
        >
          <Block block={block} marks={marks} path={`layout.${index}`} />
        </section>
      ))}
      <p>
        <a href="https://payloadcms.com">A link: a click selects, Alt-click follows it.</a>
      </p>
    </main>
  )
}
