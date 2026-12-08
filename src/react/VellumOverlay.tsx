'use client'

import { useEffect, useRef } from 'react'

import type { VellumOverlayOptions } from '../overlay/index.js'

import { createVellumOverlay } from '../overlay/index.js'

/**
 * Vellum's overlay for React sites. Render it on preview routes only, with the
 * router's refresh, e.g. `<VellumOverlay refresh={() => router.refresh()} />`.
 */
export const VellumOverlay = ({ adminOrigin, matchContent = true, refresh }: VellumOverlayOptions) => {
  const refreshRef = useRef(refresh)

  useEffect(() => {
    refreshRef.current = refresh
  })

  useEffect(
    () => createVellumOverlay({ adminOrigin, matchContent, refresh: () => refreshRef.current() }),
    [adminOrigin, matchContent],
  )

  return null
}
