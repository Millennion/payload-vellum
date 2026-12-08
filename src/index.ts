import type { CollectionSlug, Config, GlobalSlug } from 'payload'

import { deepMergeSimple } from 'payload/shared'

import { translations } from './translations.js'

export type VellumPluginConfig = {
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

/** Replaces the entity's live preview pane with Vellum's. */
const installPreview = (entity: { admin?: unknown }) => {
  const admin = (entity.admin ??= {}) as EntityAdmin
  const components = (admin.components ??= {})
  const views = (components.views ??= {})
  const edit = (views.edit ??= {})
  edit.livePreview = { ...edit.livePreview, Component: PREVIEW_COMPONENT }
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
        installPreview(collection)
      }
    }
    for (const global of config.globals ?? []) {
      if (globals[global.slug]) {
        installPreview(global)
      }
    }
    // Vellum's own texts; the project's translations win.
    config.i18n = {
      ...config.i18n,
      translations: deepMergeSimple(translations, config.i18n?.translations ?? {}),
    }
    return config
  }
