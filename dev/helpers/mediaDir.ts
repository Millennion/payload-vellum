import path from 'path'
import { fileURLToPath } from 'url'

const dev = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Where the dev app's media collection keeps its files. The e2e test's server
 * keeps its own (`VELLUM_MEDIA_DIR`), as it does its build and database: the
 * seed clears its old images on start, and a dev server may run beside it.
 */
export const mediaDir = path.resolve(dev, process.env.VELLUM_MEDIA_DIR || 'media')
