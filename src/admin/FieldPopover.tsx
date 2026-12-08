'use client'

import type { Ref } from 'react'

import { RenderFields, useTranslation } from '@payloadcms/ui'
import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

import type { CaretContext, Rect } from '../protocol.js'
import type { CaretSpot } from './caret.js'
import type { ResolvedPath } from './resolvePath.js'

import { caretRect, findCaret, placeCaret } from './caret.js'
import { formInput } from './formDom.js'
import { until } from './frames.js'

/** Moves the popover to the element's new place in the page. */
export type PopoverHandle = { move: (rect: null | Rect) => void }

type Props = {
  /** Where the click put the caret in the page's text: the field takes the cursor there. */
  caret?: CaretContext
  /** The steps above the field, worded like the form: `Card › Item 02`. */
  context: string
  /** Payload's preview iframe: the page's coordinates are relative to it. */
  iframe: HTMLIFrameElement
  /** How far the element's outline stands off it on the page: the popover keeps clear of it. */
  offset: number
  onClose: () => void
  /** Whether the whole document is read-only (locked, no permission to save). */
  readOnly: boolean
  /** Where the clicked element is in the page. */
  rect: Rect
  ref?: Ref<PopoverHandle>
  target: ResolvedPath
}

/** Space around the preview's edges, and between the popover and the element's outline. */
const GAP = 8

/** Field types that need room: an editor, a document card, fields inside fields. */
const WIDE = new Set(['array', 'blocks', 'code', 'group', 'join', 'json', 'relationship', 'upload'])

/** How wide the popover gets at most, by the field it shows; the preview's width bounds it too. */
const maxWidth = ({ fields }: ResolvedPath) => {
  const type = fields.length === 1 ? fields[0].type : 'group'
  return type === 'richText' ? 760 : WIDE.has(type) ? 640 : 480
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

/**
 * Payload's own field, next to the element clicked on the page, over the
 * live preview. It renders through `RenderFields` with the props the form
 * passes, so custom components, conditions, validation and access all apply,
 * and it writes to the same form state as the form's copy of the field.
 * Rendered into `document.body`, inside the form's React context.
 */
export const FieldPopover = ({
  caret,
  context,
  iframe,
  offset,
  onClose,
  readOnly,
  rect,
  ref,
  target,
}: Props) => {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  const anchor = useRef(rect)

  const widest = maxWidth(target)

  /**
   * Sizes the popover and puts it below the element if there is room in the
   * preview, else above; always within the preview. It grows with the field,
   * and scrolls only when the field is taller than the preview: otherwise
   * the field's menus (Lexical's, a select's) may hang out of it.
   */
  const place = useCallback(() => {
    const element = box.current
    if (!element || !iframe.isConnected) {
      return
    }
    const frame = iframe.getBoundingClientRect()
    // Whole pixels throughout: at a fraction, Chrome blurs and whitens the
    // top border of Lexical's fixed toolbar (its backdrop filter takes it in).
    element.style.width = `${Math.floor(Math.min(widest, Math.max(frame.width - 2 * GAP, 240)))}px`
    const available = Math.floor(Math.max(frame.height - 2 * GAP, 120))
    // The field's own height: menus are positioned absolutely and don't count.
    element.style.maxHeight = ''
    element.style.overflow = 'visible'
    if (element.offsetHeight > available) {
      element.style.maxHeight = `${available}px`
      element.style.overflow = 'auto'
    }

    // Payload's zoom scales the iframe.
    const scale = iframe.offsetWidth ? frame.width / iframe.offsetWidth : 1
    const { height: elementHeight, left: elementLeft, top: elementTop } = anchor.current
    const top = frame.top + elementTop * scale
    const bottom = top + elementHeight * scale
    const left = frame.left + elementLeft * scale
    const { offsetHeight: height, offsetWidth: width } = element
    // Past the overlay's outline, which stands off the element in the page's pixels.
    const distance = offset * scale + GAP

    const below = frame.bottom - bottom - distance
    const above = top - frame.top - distance
    const y = height + GAP <= below || below >= above ? bottom + distance : top - distance - height
    const x = Math.round(clamp(left, frame.left + GAP, frame.right - width - GAP))
    element.style.transform = `translate(${x}px, ${Math.round(clamp(y, frame.top + GAP, frame.bottom - height - GAP))}px)`
  }, [iframe, offset, widest])

  useImperativeHandle(
    ref,
    () => ({
      move: (next) => {
        // An element that is gone (a refresh) keeps its last place.
        if (next) {
          anchor.current = next
          place()
        }
      },
    }),
    [place],
  )

  // The popover follows the preview when the admin scrolls or resizes, and its own size.
  useLayoutEffect(() => {
    place()
    const observer = new ResizeObserver(place)
    observer.observe(box.current!.querySelector('.vellum-popover__body')!)
    observer.observe(iframe)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [iframe, place])

  /** Scrolls the popover, where it scrolls, so that the cursor shows. */
  const scrollTo = useCallback((spot: CaretSpot) => {
    const element = box.current!
    if (element.scrollHeight <= element.clientHeight) {
      return
    }
    const { bottom, top } = caretRect(spot)
    const outer = element.getBoundingClientRect()
    if (bottom > outer.bottom - GAP) {
      element.scrollTop += bottom - outer.bottom + 2 * GAP
    } else if (top < outer.top + GAP) {
      element.scrollTop -= outer.top - top + 2 * GAP
    }
  }, [])

  // The cursor goes into the field once it has rendered: where the editor
  // clicked on the page, if the field shows that text. Until then the popover
  // holds it, so Escape works, and fields with nothing to type into
  // (read-only, disabled) leave it there. Payload loads Lexical lazily: the
  // first time it can take seconds on a dev server.
  const path = `${target.parentPath}:${target.fields.map((field) => ('name' in field ? field.name : '')).join()}`
  useEffect(() => {
    const popover = box.current!
    let cancelled = false
    let waited = 0
    popover.focus({ preventScroll: true })
    void until(() => {
      // Closed, or the editor put the cursor somewhere meanwhile.
      if (cancelled || document.activeElement !== popover) {
        return true
      }
      const input = formInput(popover)
      if (!input) {
        return false
      }
      const spot = caret ? findCaret(popover, caret) : null
      // Lexical fills its editor a moment after adding it.
      if (caret && !spot && input.isContentEditable && !input.textContent && waited++ < 10) {
        return false
      }
      if (spot) {
        placeCaret(spot)
        scrollTo(spot)
      } else {
        input.focus({ preventScroll: true })
      }
      return true
    }, 600)
    return () => {
      cancelled = true
    }
  }, [caret, path, scrollTo])

  return createPortal(
    // A React handler, not a native one: menus inside the field handle Escape
    // in React first, and say so with preventDefault.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      className="vellum-popover"
      onKeyDown={(event) => {
        // Menus inside the field (a select, Lexical's) take Escape first.
        // Drawers the field opens (an upload's, a relationship's) sit
        // elsewhere in the page but pass their keys up here through React:
        // their Escape is theirs.
        if (
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          box.current?.contains(event.target as Node)
        ) {
          event.stopPropagation()
          onClose()
        }
      }}
      ref={box}
      role="dialog"
      tabIndex={-1}
    >
      <div className="vellum-popover__header">
        <span className="vellum-popover__context">{context}</span>
        <button
          aria-label={t('general:close')}
          className="vellum-popover__close"
          onClick={onClose}
          title={t('general:close')}
          type="button"
        >
          ×
        </button>
      </div>
      <div className="vellum-popover__body">
        <RenderFields
          fields={target.fields}
          forceRender
          parentIndexPath={target.parentIndexPath}
          parentPath={target.parentPath}
          parentSchemaPath={target.parentSchemaPath}
          permissions={(target.permissions ?? true) as never}
          readOnly={target.parentReadOnly || readOnly}
        />
      </div>
    </div>,
    document.body,
  )
}
