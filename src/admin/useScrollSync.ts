'use client'

import { useEffect } from 'react'

import type { AdminMessage } from '../protocol.js'

import { SCROLL_LINE } from '../protocol.js'
import { findFormElement } from './formDom.js'

/** Keys that scroll the admin when no field takes them. */
const SCROLL_KEYS = new Set([' ', 'ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp'])

const takesKeys = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches('input, select, textarea, [role="combobox"]'))

/**
 * The page follows the form while the editor scrolls it: with the wheel, a
 * touch, the keyboard or the scrollbar. The innermost field or row the page
 * marks that lies across the form's `SCROLL_LINE` is shown at the same
 * height of the page's view. Scrolling Vellum or Payload do themselves
 * (revealing a field after a click on the page) doesn't move the page.
 */
export const useScrollSync = ({
  column,
  enabled,
  form,
  paths,
  post,
}: {
  /** The form's column: the editor scrolls it, or the admin around it. */
  column: string
  /** Off while the form is hidden (Payload's expanded preview). */
  enabled: boolean
  /** The form's fields, inside the column. */
  form: string
  /** The paths the page marks. */
  paths: () => string[]
  post: (message: AdminMessage) => void
}) => {
  useEffect(() => {
    if (!enabled) {
      return
    }
    /** Until when scrolling counts as the editor's. */
    let byEditorUntil = 0
    let draggingScrollbar = false
    let frame = 0
    let sent = ''

    const byEditor = (milliseconds: number) => {
      byEditorUntil = Math.max(byEditorUntil, performance.now() + milliseconds)
    }
    const columnElement = () => document.querySelector(column)
    const inColumn = (target: EventTarget | null) =>
      target instanceof Element && target.closest(column) !== null
    /** The window, or an element around the form column: what scrolls the form. */
    const scrollsForm = (target: EventTarget | null) => {
      const element = columnElement()
      return (
        Boolean(element) &&
        (target === document ||
          (target instanceof Element && target !== element && target.contains(element)))
      )
    }

    const sync = () => {
      frame = 0
      const element = columnElement()
      const fields = element?.querySelector(form)
      if (!element || !fields) {
        return
      }
      const view = element.getBoundingClientRect()
      const top = Math.max(view.top, 0)
      const bottom = Math.min(view.bottom, window.innerHeight)
      if (bottom <= top) {
        return
      }
      const line = top + (bottom - top) * SCROLL_LINE
      let found: { path: string; rect: DOMRect } | null = null
      for (const path of paths()) {
        const rect = findFormElement(fields, path)?.getBoundingClientRect()
        if (
          rect?.height &&
          rect.top <= line &&
          rect.bottom >= line &&
          (!found || rect.height < found.rect.height)
        ) {
          found = { path, rect }
        }
      }
      if (!found) {
        return
      }
      const fraction = (line - found.rect.top) / found.rect.height
      const key = `${found.path} ${fraction.toFixed(3)}`
      if (key !== sent) {
        sent = key
        post({ type: 'vellum:scroll', fraction, path: found.path })
      }
    }

    const onScroll = (event: Event) => {
      if (
        scrollsForm(event.target) &&
        (draggingScrollbar || performance.now() < byEditorUntil) &&
        !frame
      ) {
        frame = requestAnimationFrame(sync)
      }
    }
    const onWheel = (event: WheelEvent) => {
      if (inColumn(event.target)) {
        byEditor(300)
      }
    }
    // A flick keeps scrolling after the finger is up.
    const onTouchMove = (event: TouchEvent) => {
      if (inColumn(event.target)) {
        byEditor(1000)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key) && !takesKeys(event.target)) {
        byEditor(800)
      }
    }
    // A press on a scrollbar lands on the element that scrolls, not inside it.
    const onPointerDown = (event: PointerEvent) => {
      draggingScrollbar =
        event.target === document.documentElement ||
        (scrollsForm(event.target) && event.offsetX >= (event.target as Element).clientWidth)
    }
    const onPointerUp = () => {
      if (draggingScrollbar) {
        draggingScrollbar = false
        byEditor(300)
      }
    }

    const options = { capture: true, passive: true }
    window.addEventListener('scroll', onScroll, options)
    window.addEventListener('wheel', onWheel, options)
    window.addEventListener('touchmove', onTouchMove, options)
    window.addEventListener('keydown', onKeyDown, options)
    window.addEventListener('pointerdown', onPointerDown, options)
    window.addEventListener('pointerup', onPointerUp, options)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll, options)
      window.removeEventListener('wheel', onWheel, options)
      window.removeEventListener('touchmove', onTouchMove, options)
      window.removeEventListener('keydown', onKeyDown, options)
      window.removeEventListener('pointerdown', onPointerDown, options)
      window.removeEventListener('pointerup', onPointerUp, options)
    }
  }, [column, enabled, form, paths, post])
}
