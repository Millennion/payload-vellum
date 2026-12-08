import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import path from 'path'
import { buildConfig } from 'payload'
import { vellumPlugin } from 'payload-vellum'
import { fileURLToPath } from 'url'

import { Pages } from './collections/Pages.js'
import { mediaDir } from './helpers/mediaDir.js'
import { testEmailAdapter } from './helpers/testEmailAdapter.js'
import { seed } from './seed.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

if (!process.env.ROOT_DIR) {
  process.env.ROOT_DIR = dirname
}

/**
 * Without a DATABASE_URL (and in tests) the dev app runs on an in-memory
 * MongoDB, kept across hot reloads and seeded on start. One member is enough
 * for transactions; with three, an election right after the start interrupted
 * Payload's index builds ("operation was interrupted").
 */
const memoryDB = globalThis as { vellumMemoryDB?: Promise<MongoMemoryReplSet> }

const buildConfigWithMemoryDB = async () => {
  if (process.env.NODE_ENV === 'test' || !process.env.DATABASE_URL) {
    memoryDB.vellumMemoryDB ??= MongoMemoryReplSet.create({
      replSet: { count: 1, dbName: 'payloadmemory' },
    })
    process.env.DATABASE_URL = `${(await memoryDB.vellumMemoryDB).getUri()}&retryWrites=true`
  }

  return buildConfig({
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [
      Pages,
      {
        slug: 'media',
        fields: [],
        upload: {
          staticDir: mediaDir,
        },
      },
      {
        slug: 'authors',
        admin: { useAsTitle: 'name' },
        fields: [{ name: 'name', type: 'text', required: true }],
      },
    ],
    db: mongooseAdapter({
      ensureIndexes: true,
      url: process.env.DATABASE_URL || '',
    }),
    editor: lexicalEditor(),
    email: testEmailAdapter,
    onInit: async (payload) => {
      await seed(payload)
    },
    plugins: [
      vellumPlugin({
        // A text offset other than the default: the e2e test sees the option arrive.
        appearance: { offset: { text: 5 } },
        collections: {
          pages: true,
        },
      }),
    ],
    secret: process.env.PAYLOAD_SECRET || 'test-secret_key',
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
    upload: {
      transformers: [sharpTransformer()],
    },
  })
}

export default buildConfigWithMemoryDB()
