'use client'

import type { KeyboardEvent } from 'react'

import React, { useState } from 'react'

type Attributes = Record<string, string>

export type AccordionItem = {
  body?: null | string
  /** `data-vellum` for the item and its fields, where the page marks them. */
  marks: { body: Attributes; row: Attributes; title: Attributes }
  title?: null | string
}

/** As in Base UI's accordion: arrows, Home and End move between the items' buttons. */
const moveFocus = (event: KeyboardEvent<HTMLButtonElement>) => {
  const buttons = Array.from(
    event.currentTarget.closest('.dev-accordion')!.querySelectorAll('button'),
  )
  const index = buttons.indexOf(event.currentTarget)
  const next = {
    ArrowDown: buttons[index + 1],
    ArrowUp: buttons[index - 1],
    End: buttons[buttons.length - 1],
    Home: buttons[0],
  }[event.key]
  if (next) {
    event.preventDefault()
    next.focus()
  }
}

/**
 * Questions that open one at a time, built the way sites build accordions:
 * the title sits in the button that opens its item, under a pseudo-element
 * that makes the whole row clickable, and a closed item's text isn't
 * rendered.
 */
export const Accordion = ({ items }: { items: AccordionItem[] }) => {
  const [open, setOpen] = useState<null | number>(null)
  return (
    <div className="dev-accordion">
      <style>{`
        .dev-accordion__trigger {
          all: unset; position: relative; display: flex; justify-content: space-between;
          width: 100%; cursor: pointer; font-size: 20px; font-weight: 600;
        }
        .dev-accordion__trigger::after { content: ''; position: absolute; inset: -12px 0; }
      `}</style>
      {items.map((item, index) => (
        <div
          key={index}
          {...item.marks.row}
          style={{ borderTop: '1px solid #eee', padding: '12px 0' }}
        >
          <h3 style={{ margin: 0 }}>
            <button
              aria-expanded={open === index}
              className="dev-accordion__trigger"
              onClick={() => setOpen(open === index ? null : index)}
              onKeyDown={moveFocus}
              type="button"
            >
              <span {...item.marks.title}>{item.title}</span>
              <span aria-hidden="true">{open === index ? '−' : '+'}</span>
            </button>
          </h3>
          {open === index && <p {...item.marks.body}>{item.body}</p>}
        </div>
      ))}
    </div>
  )
}
