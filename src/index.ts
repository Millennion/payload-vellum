import type { CollectionSlug, Config, GlobalSlug } from 'payload'

import { deepMergeSimple } from 'payload/shared'

import type { AppearanceOptions } from './protocol.js'

import { translations } from './translations.js'

/**
 * How the overlay looks on the page: `color` for outlines, labels and the row
 * toolbar, `contrastColor` for text and icons on it, `errorColor`,
 * `lockedColor`, and how far outlines stand off their element, in pixels:
 * `offset.text` for fields the page shows as text, `offset.other` for blocks,
 * array rows, images and groups. Anything left out keeps Vellum's default.
 */
export type VellumAppearance = AppearanceOptions

export type VellumPluginConfig = {
  /** Colours and outline offsets of the overlay on the page. */
  appearance?: VellumAppearance
  /** Collections to edit visually. They need `admin.livePreview` configured. */
  collections?: Partial<Record<CollectionSlug, true>>
  /** Leaves the config untouched. */
  disabled?: boolean
  /** Globals to edit visually. They need `admin.livePreview` configured. */
  globals?: Partial<Record<GlobalSlug, true>>
}

const PREVIEW_COMPONENT = 'payload-vellum/client#VellumPreview'

type EntityAdmin = {
  components?: { views?: { edit?: { livePreview?: Record<string, unknown> } } }
}

/**
 * Replaces the entity's live preview pane with Vellum's. Options reach the
 * pane as its `clientProps`.
 */
const installPreview = (entity: { admin?: unknown }, appearance: undefined | VellumAppearance) => {
  const admin = (entity.admin ??= {}) as EntityAdmin
  const components = (admin.components ??= {})
  const views = (components.views ??= {})
  const edit = (views.edit ??= {})
  edit.livePreview = {
    ...edit.livePreview,
    Component: appearance
      ? { clientProps: { appearance }, path: PREVIEW_COMPONENT }
      : PREVIEW_COMPONENT,
  }
}

export const vellumPlugin =
  (options: VellumPluginConfig = {}) =>
  (config: Config): Config => {
    if (options.disabled) {
      return config
    }
    // Widened to string keys: with a project's generated types, the slugs are unions.
    const collections: Partial<Record<string, true>> = options.collections ?? {}
    const globals: Partial<Record<string, true>> = options.globals ?? {}
    for (const collection of config.collections ?? []) {
      if (collections[collection.slug]) {
        installPreview(collection, options.appearance)
      }
    }
    for (const global of config.globals ?? []) {
      if (globals[global.slug]) {
        installPreview(global, options.appearance)
      }
    }
    // Vellum's own texts; the project's translations win.
    config.i18n = {
      ...config.i18n,
      translations: deepMergeSimple(translations, config.i18n?.translations ?? {}),
    }
    return config
  }
