'use client'

import { useRouter } from 'next/navigation.js'
import { VellumOverlay } from 'payload-vellum/react'
import React from 'react'

export const PreviewOverlay = () => {
  const router = useRouter()
  return <VellumOverlay refresh={() => router.refresh()} />
}
