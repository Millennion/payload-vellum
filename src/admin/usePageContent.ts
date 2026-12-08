'use client'

import {
  useConfig,
  useDocumentEvents,
  useDocumentInfo,
  useForm,
  useLocale,
} from '@payloadcms/ui'
import { useEffect, useRef } from 'react'

import type { PageContent } from '../protocol.js'

import { pageContent } from './content.js'

/**
 * While `enabled`, reads the document as the page renders it, on start and
 * after each save, and hands what it shows to `send`: the overlay finds the
 * document's rows and fields on the page by it. Read through Payload's REST
 * API with depth 1, the latest draft, and the fallback locale's values where
 * the page shows those instead of empty fields; Payload's form has neither.
 * A save of another document (an author edited in a drawer) reads it again
 * too: the page may show its title.
 */
export const usePageContent = ({
  enabled,
  send,
}: {
  enabled: boolean
  send: (content: PageContent) => void
}) => {
  const { id, collectionSlug, globalSlug } = useDocumentInfo()
  const { config, getEntityConfig } = useConfig()
  const { mostRecentUpdate } = useDocumentEvents()
  const locale = useLocale()
  const { getField } = useForm()
  const sendRef = useRef(send)

  useEffect(() => {
    sendRef.current = send
  })

  useEffect(() => {
    // A new document has nothing saved the page could show.
    if (!enabled || (collectionSlug && id === undefined)) {
      return
    }
    const entity = collectionSlug
      ? getEntityConfig({ collectionSlug })
      : getEntityConfig({ globalSlug: globalSlug! })
    if (!entity) {
      return
    }
    const params = new URLSearchParams({ depth: '1', draft: 'true' })
    if (config.localization && locale?.code) {
      params.set('locale', locale.code)
    }
    const api = `${config.serverURL}${config.routes.api}`
    const url = collectionSlug
      ? `${api}/${collectionSlug}/${encodeURIComponent(String(id))}?${params}`
      : `${api}/globals/${globalSlug}?${params}`
    const controller = new AbortController()
    void fetch(url, { credentials: 'include', signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((doc: unknown) => {
        if (doc === null || typeof doc !== 'object') {
          return
        }
        sendRef.current(
          pageContent(entity.fields, doc as Record<string, unknown>, {
            blocksMap: config.blocksMap ?? {},
            isShown: (path) => getField(path)?.passesCondition !== false,
            titleOf: (slug) =>
              (getEntityConfig({ collectionSlug: slug }) as { admin?: { useAsTitle?: string } } | undefined)
                ?.admin?.useAsTitle,
          }),
        )
      })
      // The page keeps its marks. Aborted: a newer read is on its way.
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          // eslint-disable-next-line no-console -- without it, nothing says why nothing is found
          console.error('Vellum: reading what the document shows failed.', error)
        }
      })
    return () => controller.abort()
  }, [
    collectionSlug,
    config,
    enabled,
    getEntityConfig,
    getField,
    globalSlug,
    id,
    locale?.code,
    mostRecentUpdate,
  ])
}
