import type { StaticLabel } from 'payload'

import type { VellumTexts } from '../translations.js'
import type { Crumb } from './resolvePath.js'

import { translations } from '../translations.js'

/** The admin's language: `i18n` from Payload's `useTranslation()`. */
export type Language = { fallbackLanguage?: string; language: string }

/**
 * One of Vellum's own texts in the admin's language, from the translations
 * the plugin adds: `i18n` from Payload's `useTranslation()`. Undefined in a
 * language Vellum has no texts in (it has English and German), where
 * Payload's `t` would show the key.
 */
export const vellumText = (i18n: { translations: object }, key: keyof VellumTexts) =>
  (i18n.translations as { vellum?: Partial<VellumTexts> }).vellum?.[key]

/**
 * One of Payload's own texts in the admin's language, if this Payload has it:
 * Payload 3 lacks some of Payload 4's (`general:dragToMove`).
 */
export const payloadText = (i18n: { translations: object }, group: string, key: string) =>
  (i18n.translations as Record<string, Record<string, string> | undefined>)[group]?.[key]

/**
 * The row toolbar grip's name: Payload's own (Payload 4), else Vellum's in
 * English or German, else Vellum's English.
 */
export const dragText = (i18n: { translations: object }) =>
  payloadText(i18n, 'general', 'dragToMove') ??
  vellumText(i18n, 'dragToMove') ??
  translations.en.vellum.dragToMove

/** At most this many steps, the last ones: the field and what holds it. */
const MAX_CRUMBS = 3

/** A label in the admin's language, picked the way Payload's `getTranslation` does. */
export const translateLabel = (
  label: StaticLabel | undefined,
  { fallbackLanguage, language }: Language,
): string => {
  if (typeof label === 'string' || !label) {
    return label ?? ''
  }
  return (
    label[language] ??
    (fallbackLanguage ? label[fallbackLanguage] : undefined) ??
    Object.values(label)[0] ??
    ''
  )
}

/**
 * The label the page shows for a path, worded like Payload's form:
 * `Card › Item 02 › Title`. Array rows carry their number, as in the form.
 */
export const formatCrumbs = (crumbs: Crumb[], language: Language): string =>
  crumbs
    .slice(-MAX_CRUMBS)
    .map(({ label, rowIndex }) => {
      const text = translateLabel(label, language)
      return rowIndex === undefined
        ? text
        : `${text} ${String(rowIndex + 1).padStart(2, '0')}`.trim()
    })
    .filter(Boolean)
    .join(' › ')
