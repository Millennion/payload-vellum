import type { BlocksFieldClient, ClientBlock } from 'payload'

/**
 * The blocks a blocks field allows: its own, and those it references by slug
 * from the config's `blocksMap`. Payload 4 keeps both in `blocks`. Payload 3
 * keeps the references apart, in `blockReferences`, and then has no `blocks`
 * at all: a site still on Payload 3 that registers its blocks once is read
 * too.
 */
export const blocksOf = (
  field: BlocksFieldClient,
  blocksMap: Record<string, ClientBlock>,
): ClientBlock[] => {
  const { blockReferences = [], blocks = [] } = field as {
    blockReferences?: (ClientBlock | string)[]
    blocks?: BlocksFieldClient['blocks']
  }
  return [...blocks, ...blockReferences].flatMap((entry) => {
    const block = typeof entry === 'string' ? blocksMap[entry] : entry
    return block ? [block] : []
  })
}
