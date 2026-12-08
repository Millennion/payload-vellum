'use client'

import type { FormState } from 'payload'

import {
  LivePreviewWindow,
  useConfig,
  useDocumentInfo,
  useForm,
  useFormFields,
  useFormSubmitted,
  useLivePreviewContext,
  useOperation,
  useTranslation,
} from '@payloadcms/ui'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type {
  AdminMessage,
  AppearanceOptions,
  CaretContext,
  PageContent,
  Rect,
  RowAction,
  ToolbarPart,
} from '../protocol.js'
import type { PopoverHandle } from './FieldPopover.js'
import type { ResolvedPath } from './resolvePath.js'

import { isVellumMessage, resolveAppearance } from '../protocol.js'
import { outlineOffset, showsAsText } from './appearance.js'
import { findCaret, placeCaret } from './caret.js'
import { FieldPopover } from './FieldPopover.js'
import {
  findFormElement,
  formAcceptsTyping,
  formInput,
  openCollapsible,
  openTab,
  pathFromFormElement,
} from './formDom.js'
import { nextFrame, until } from './frames.js'
import { dragText, formatCrumbs, vellumText } from './labels.js'
import { resolvePath } from './resolvePath.js'
import { canMoveTo, rowActions, rowIndexOf } from './rows.js'
import { typingOnPage } from './typing.js'
import { usePageContent } from './usePageContent.js'
import { useRowActions } from './useRowActions.js'
import { useScrollSync } from './useScrollSync.js'
import './index.css'

const originOf = (url: null | string | undefined): null | string => {
  try {
    return url ? new URL(url).origin : null
  } catch {
    return null
  }
}

const MAIN_COLUMN = '.collection-edit__main'
const MAIN_FORM = `${MAIN_COLUMN} .document-fields`

/** A field's element in the document's form, if it is rendered. */
const findInForm = (path: string) => {
  const form = document.querySelector(MAIN_FORM)
  return form && findFormElement(form, path)
}

/** Whether a path names a block or array row rather than a field. */
const isRowPath = (path: string, target: ResolvedPath) => {
  const last = target.ancestors.at(-1)
  return last?.kind === 'row' && path === `${last.path}.${last.rowIndex}`
}

/**
 * The form's validation errors by path, as JSON: a string, so the pane only
 * re-renders when they change, not on every keystroke.
 */
const errorsOf = ([fields]: [FormState, unknown]): string => {
  const errors: Record<string, string> = {}
  for (const [path, field] of Object.entries(fields)) {
    if (field.valid === false) {
      errors[path] = field.errorMessage ?? ''
    }
  }
  return JSON.stringify(errors)
}

/** An array or blocks field's rows, as far as the page's row actions depend on them. */
type ListState = { count: number; loading: boolean }

/**
 * How many rows each array and blocks field has, and whether one is loading,
 * as JSON: the last row can't move down, and nothing is done to a field
 * while the server builds a new row.
 */
const listsOf = ([fields]: [FormState, unknown]): string => {
  const lists: Record<string, ListState> = {}
  for (const [path, field] of Object.entries(fields)) {
    if (field.rows) {
      lists[path] = {
        count: field.rows.length,
        loading: field.rows.some((row) => row.isLoading),
      }
    }
  }
  return JSON.stringify(lists)
}

/** Payload 4's expanded preview, which hides the form. Payload 3 has none: neither is there. */
type ExpandedPreview = { isExpanded?: boolean; setIsExpanded?: (expanded: boolean) => void }

/** A field open in a popover next to its element on the page. */
type Popover = {
  /** Where the click put the caret in the page's text: the field takes the cursor there. */
  caret?: CaretContext
  context: string
  path: string
  rect: Rect
  target: ResolvedPath
}

/** What the plugin passes to the pane (`clientProps`). */
type VellumPreviewProps = {
  /** How the overlay looks on the page: the plugin's `appearance` option. */
  appearance?: AppearanceOptions
}

/**
 * Vellum's live preview pane. Replaces Payload's pane and renders inside the
 * document form: Payload's preview window plus the message bridge to the
 * overlay. A click on the page lets a text field be typed into right there,
 * and opens any other field in a popover next to it; the form scrolls to the
 * field either way. Focusing a field in the form outlines it on the page.
 */
export const VellumPreview = ({ appearance: appearanceOptions }: VellumPreviewProps) => {
  // Serialized by Payload: compared by value, so a new render with the same options keeps it.
  const appearanceKey = JSON.stringify(appearanceOptions ?? {})
  const appearance = useMemo(
    () => resolveAppearance(JSON.parse(appearanceKey) as AppearanceOptions),
    [appearanceKey],
  )
  const { collectionSlug, docPermissions, globalSlug, hasSavePermission } = useDocumentInfo()
  const livePreview = useLivePreviewContext()
  const { iframeRef, popupRef, url } = livePreview
  const { isExpanded = false, setIsExpanded } = livePreview as ExpandedPreview
  const { config, getEntityConfig } = useConfig()
  const { disabled: formDisabled, dispatchFields, getField, setModified } = useForm()
  const operation = useOperation()
  const submitted = useFormSubmitted()
  const formErrors = useFormFields(errorsOf)
  const lists = useFormFields(listsOf)
  const { i18n, t } = useTranslation()
  /** The paths the page marks, from `vellum:paths`; `pathsVersion` counts their arrivals. */
  const pagePaths = useRef<string[]>([])
  const [pathsVersion, setPathsVersion] = useState(0)
  const [popover, setPopover] = useState<null | Popover>(null)
  const popoverHandle = useRef<PopoverHandle>(null)
  const documentReadOnly = formDisabled || hasSavePermission === false
  /** The field being typed into on the page: only its input is written to the form. */
  const typingPath = useRef<null | string>(null)
  /** Counts clicks on the page, so a slow answer to an earlier one is dropped. */
  const selection = useRef(0)
  /** Whether the page finds the document's rows and fields by their content. */
  const [matching, setMatching] = useState(false)
  /** What the document shows, as last sent to the page: a reloaded page gets it again. */
  const content = useRef<null | PageContent>(null)

  const entity = collectionSlug
    ? getEntityConfig({ collectionSlug })
    : getEntityConfig({ globalSlug: globalSlug! })
  const origin = originOf(url)

  const resolve = useCallback(
    (path: string): null | ResolvedPath =>
      entity
        ? resolvePath(entity.fields, path, {
            blocksMap: config.blocksMap ?? {},
            getBlockType: (rowPath) => getField(`${rowPath}.blockType`)?.value as string | undefined,
            operation: operation === 'create' ? 'create' : 'update',
            permissions: docPermissions?.fields,
            rootSchemaPath: entity.slug,
          })
        : null,
    [config.blocksMap, docPermissions, entity, getField, operation],
  )

  const postToPreview = useCallback(
    (message: AdminMessage) => {
      if (!origin) {
        return
      }
      iframeRef.current?.contentWindow?.postMessage(message, origin)
      if (popupRef?.current && !popupRef.current.closed) {
        popupRef.current.postMessage(message, origin)
      }
    },
    [iframeRef, origin, popupRef],
  )

  /**
   * Opens the tabs and rows on the way to a field in Payload's form, scrolls to
   * it and, with `focus`, puts the cursor in it: where the editor clicked on
   * the page, with `caret`. A row only scrolls into view. Without `focus`
   * (text typed on the page), Payload's expanded preview stays expanded.
   * Returns the field's element in the form, if it shows.
   */
  const revealInForm = useCallback(
    async (
      path: string,
      { caret, focus }: { caret?: CaretContext; focus: boolean },
    ): Promise<HTMLElement | null> => {
      const target = resolve(path)
      if (!target) {
        return null
      }
      if (isExpanded) {
        if (!focus) {
          return findInForm(path)
        }
        // Payload's expanded preview hides the form: bring it back.
        setIsExpanded?.(false)
        await nextFrame()
      }
      const form = document.querySelector(MAIN_FORM)
      if (!form) {
        return null
      }
      // Fields render once near the viewport: while something isn't there
      // yet, scroll to the innermost row on the way that is.
      const scrollToClosestRow = () => {
        const closest = [...target.ancestors]
          .reverse()
          .map((ancestor) =>
            ancestor.kind === 'row'
              ? findFormElement(form, `${ancestor.path}.${ancestor.rowIndex}`)
              : null,
          )
          .find(Boolean)
        closest?.scrollIntoView({ block: 'center' })
        return false
      }
      for (const ancestor of target.ancestors) {
        if (ancestor.kind === 'tab') {
          await until(() => openTab(form, ancestor) || scrollToClosestRow(), 60)
          await nextFrame()
        }
        if (ancestor.kind === 'collapsible') {
          await until(() => openCollapsible(form, ancestor.path) || scrollToClosestRow(), 60)
          await nextFrame()
        }
        if (ancestor.kind === 'row') {
          const rows = getField(ancestor.path)?.rows ?? []
          if (rows[ancestor.rowIndex]?.collapsed) {
            dispatchFields({
              type: 'SET_ROW_COLLAPSED',
              path: ancestor.path,
              updatedRows: rows.map((row, index) =>
                index === ancestor.rowIndex ? { ...row, collapsed: false } : row,
              ),
            })
          }
        }
      }
      await until(() => Boolean(findFormElement(form, path)) || scrollToClosestRow(), 60)
      const element = findFormElement(form, path)
      if (!element) {
        return null
      }
      element.scrollIntoView({ behavior: 'smooth', block: 'center' })
      element.classList.add('vellum-flash')
      setTimeout(() => element.classList.remove('vellum-flash'), 1200)
      if (focus && !isRowPath(path, target)) {
        const spot = caret ? findCaret(element, caret) : null
        if (spot) {
          placeCaret(spot)
        } else {
          formInput(element)?.focus({ preventScroll: true })
        }
      }
      return element
    },
    [dispatchFields, getField, isExpanded, resolve, setIsExpanded],
  )

  /**
   * After a row action: the page shows the row (moved, copied, added) once it
   * has refreshed, and the form scrolls to it as soon as it renders it.
   */
  const {
    drawer: blocksDrawer,
    move: moveRow,
    perform: performRowAction,
  } = useRowActions(
    useCallback(
      (path: null | string) => {
        postToPreview({ type: 'vellum:show', afterRefresh: true, path, scroll: true })
        if (path) {
          void nextFrame().then(() => revealInForm(path, { focus: false }))
        }
      },
      [postToPreview, revealInForm],
    ),
  )

  /** The row at a path of the page, and what the form allows doing to it now. */
  const rowOf = useCallback(
    (path: string) => {
      const target = resolve(path)
      const list = target?.list
      if (!list) {
        return null
      }
      const rowIndex = rowIndexOf(path, list)
      const rows = getField(list.path)?.rows ?? []
      const allowed = rowActions({
        list,
        loading: rows.some((row) => row.isLoading),
        readOnly: documentReadOnly || target.readOnly,
        rowCount: rows.length,
        rowIndex,
      })
      return { allowed, list, rowCount: rows.length, rowIndex }
    },
    [documentReadOnly, getField, resolve],
  )

  /** A row action chosen on the page, if the form still allows it there. */
  const onRowAction = useCallback(
    (path: string, action: RowAction) => {
      const row = rowOf(path)
      if (row?.allowed.includes(action)) {
        setPopover(null)
        performRowAction(row.list, row.rowIndex, action)
      }
    },
    [performRowAction, rowOf],
  )

  /** A row dragged on the page to index `to` of its list, if the form still allows it. */
  const onRowMove = useCallback(
    (path: string, to: number) => {
      const row = rowOf(path)
      if (row && canMoveTo({ actions: row.allowed, rowCount: row.rowCount, rowIndex: row.rowIndex, to })) {
        setPopover(null)
        moveRow(row.list, row.rowIndex, to)
      }
    },
    [moveRow, rowOf],
  )

  /**
   * A click on the page. A text field whose element shows its value as a text
   * node of its own is typed into on the page, if Payload's form would let the
   * editor type into it. Any other field opens in a popover next to the
   * element. The form scrolls to the field either way, without taking the
   * cursor. A block or array row, and anything clicked in Payload's pop-out
   * window, opens in the form. The field takes the cursor at the letter
   * clicked (`caret`), where it shows the page's text there.
   */
  const select = useCallback(
    async (
      path: string,
      rect: Rect,
      pageTexts: string[] | undefined,
      caret: CaretContext | undefined,
      inPopup: boolean,
    ) => {
      const current = ++selection.current
      typingPath.current = null
      const target = resolve(path)
      if (!target || isRowPath(path, target) || inPopup || !iframeRef.current) {
        setPopover(null)
        await revealInForm(path, { caret, focus: true })
        return
      }
      const openPopover = () =>
        setPopover({
          caret,
          context: formatCrumbs(target.crumbs.slice(0, -1), i18n),
          path,
          rect,
          target,
        })
      const typing =
        !target.readOnly && !documentReadOnly
          ? typingOnPage(target.fields[0], getField(path)?.value, pageTexts)
          : null
      if (!typing) {
        openPopover()
        await revealInForm(path, { focus: false })
        return
      }
      setPopover(null)
      const element = await revealInForm(path, { focus: false })
      // The editor moved on meanwhile (another click, the cursor put into the
      // form): typing on the page would take the cursor back.
      if (current !== selection.current || document.activeElement !== iframeRef.current) {
        return
      }
      // Field access and locks show in Payload's own input. In the expanded
      // preview the field may not be rendered: its config decides alone.
      if (element && !formAcceptsTyping(element)) {
        openPopover()
        return
      }
      typingPath.current = path
      postToPreview({ type: 'vellum:edit', multiline: typing.multiline, path, text: typing.text })
    },
    [documentReadOnly, getField, i18n, iframeRef, postToPreview, resolve, revealInForm],
  )

  /** Text typed on the page goes into the form, as typing into the field would. */
  const typeIntoForm = useCallback(
    (path: string, value: string) => {
      if (path !== typingPath.current) {
        return
      }
      const element = findInForm(path)
      if (formDisabled || (element && !formAcceptsTyping(element))) {
        typingPath.current = null
        const saved = getField(path)?.value
        postToPreview({ type: 'vellum:stop', path, value: typeof saved === 'string' ? saved : '' })
        return
      }
      dispatchFields({ type: 'UPDATE', path, value })
      setModified(true)
    },
    [dispatchFields, formDisabled, getField, postToPreview, setModified],
  )

  const popoverPath = popover?.path ?? null

  // Page → admin: a click on the page opens the field in the form or lets it
  // be typed into on the page; typed text goes into the form; the page's
  // paths get their labels, in the editor's language.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!origin || event.origin !== origin) {
        return
      }
      const fromPreview =
        event.source === iframeRef.current?.contentWindow ||
        (popupRef?.current && event.source === popupRef.current)
      if (!fromPreview || !isVellumMessage(event.data)) {
        return
      }
      if (event.data.type === 'vellum:select') {
        const inPopup = Boolean(popupRef?.current && event.source === popupRef.current)
        const { caret, path, rect, texts } = event.data
        void select(path, rect, texts, caret, inPopup)
      }
      if (event.data.type === 'vellum:deselect') {
        setPopover(null)
      }
      if (event.data.type === 'vellum:rect' && event.data.path === popoverPath) {
        popoverHandle.current?.move(event.data.rect)
      }
      if (event.data.type === 'vellum:input') {
        typeIntoForm(event.data.path, event.data.value)
      }
      if (event.data.type === 'vellum:row') {
        onRowAction(event.data.path, event.data.action)
      }
      if (event.data.type === 'vellum:move') {
        onRowMove(event.data.path, event.data.to)
      }
      if (event.data.type === 'vellum:ready') {
        postToPreview({ type: 'vellum:appearance', appearance })
      }
      if (event.data.type === 'vellum:ready' && event.data.matchContent) {
        setMatching(true)
        if (content.current) {
          postToPreview({ type: 'vellum:content', content: content.current })
        }
      }
      if (event.data.type === 'vellum:paths') {
        pagePaths.current = event.data.paths
        setPathsVersion((version) => version + 1)
        const labels: Record<string, string> = {}
        const text: string[] = []
        for (const path of event.data.paths) {
          const target = resolve(path)
          const label = target && formatCrumbs(target.crumbs, i18n)
          if (label) {
            labels[path] = label
          }
          if (target && showsAsText(target)) {
            text.push(path)
          }
        }
        // The names of Payload's row menu, and of its rows' drag handle.
        // "Add After": the new row comes next, below or to the right. In a
        // language Vellum has no texts in, Payload's own "Add Below".
        const actions: Record<ToolbarPart, string> = {
          add: vellumText(i18n, 'addAfter') ?? t('general:addBelow'),
          drag: dragText(i18n),
          duplicate: t('general:duplicate'),
          moveDown: t('general:moveDown'),
          moveUp: t('general:moveUp'),
          remove: t('general:remove'),
        }
        // The appearance again: the overlay may have started before this pane listened.
        postToPreview({ type: 'vellum:appearance', appearance })
        postToPreview({ type: 'vellum:labels', actions, labels, text })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [
    appearance,
    i18n,
    iframeRef,
    onRowAction,
    onRowMove,
    origin,
    popoverPath,
    popupRef,
    postToPreview,
    resolve,
    select,
    t,
    typeIntoForm,
  ])

  // A click in the form closes the popover: the field is edited there now.
  // Payload's menus and drawers open outside the form, so they leave it open.
  useEffect(() => {
    if (!popoverPath) {
      return
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(MAIN_COLUMN)) {
        setPopover(null)
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [popoverPath])

  // Form → page: the page's fields that have errors or may not be changed,
  // and what can be done to its rows; again whenever the page reports its
  // paths (after a save or a reload).
  useEffect(() => {
    const shown = submitted ? (JSON.parse(formErrors) as Record<string, string>) : {}
    const listStates = JSON.parse(lists) as Record<string, ListState>
    const errors: Record<string, string> = {}
    const readOnly: string[] = []
    const rows: Record<string, RowAction[]> = {}
    for (const path of pagePaths.current) {
      if (path in shown) {
        errors[path] = shown[path]
      }
      const target = resolve(path)
      if (!target) {
        continue
      }
      const fieldReadOnly = documentReadOnly || target.readOnly
      if (target.list) {
        const list = listStates[target.list.path]
        rows[path] = rowActions({
          list: target.list,
          loading: list?.loading,
          readOnly: fieldReadOnly,
          rowCount: list?.count ?? 0,
          rowIndex: rowIndexOf(path, target.list),
        })
      } else if (fieldReadOnly) {
        readOnly.push(path)
      }
    }
    postToPreview({ type: 'vellum:state', errors, readOnly, rows })
  }, [documentReadOnly, formErrors, lists, pathsVersion, postToPreview, resolve, submitted])

  // Document → page: what the document shows, after each save, for the page
  // to find its rows and fields by.
  usePageContent({
    enabled: matching,
    send: useCallback(
      (next: PageContent) => {
        content.current = next
        postToPreview({ type: 'vellum:content', content: next })
      },
      [postToPreview],
    ),
  })

  // Form → page: the page follows the form as the editor scrolls it.
  useScrollSync({
    column: MAIN_COLUMN,
    enabled: !isExpanded,
    form: '.document-fields',
    paths: useCallback(() => pagePaths.current, []),
    post: postToPreview,
  })

  // Form → page: focusing a field, in the form or a popover, outlines it on the page.
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Element
      // Not drawers and dialogs: their fields aren't the document's.
      if (!target.closest(`${MAIN_COLUMN}, .vellum-popover`)) {
        return
      }
      const path = pathFromFormElement(target)
      if (path) {
        postToPreview({ type: 'vellum:show', path })
      }
    }
    document.addEventListener('focusin', onFocusIn)
    return () => document.removeEventListener('focusin', onFocusIn)
  }, [postToPreview])

  return (
    <>
      <LivePreviewWindow collectionSlug={collectionSlug} globalSlug={globalSlug} />
      {popover && iframeRef.current && (
        <FieldPopover
          caret={popover.caret}
          context={popover.context}
          iframe={iframeRef.current}
          key={popover.path}
          offset={outlineOffset(appearance, popover.target)}
          onClose={() => setPopover(null)}
          readOnly={documentReadOnly}
          rect={popover.rect}
          ref={popoverHandle}
          target={popover.target}
        />
      )}
      {blocksDrawer}
    </>
  )
}
