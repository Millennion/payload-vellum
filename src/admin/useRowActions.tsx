'use client'

import type { ClientBlock } from 'payload'

import {
  BlocksDrawer,
  useConfig,
  useDrawerSlug,
  useForm,
  useModal,
  useTranslation,
} from '@payloadcms/ui'
import React, { useCallback, useState } from 'react'

import type { RowAction } from '../protocol.js'
import type { RowList } from './resolvePath.js'

import { blocksOf } from './blocks.js'

/** A block to be added: the blocks drawer is open to pick it. */
type Adding = { list: { field: { type: 'blocks' } } & RowList; rowIndex: number }

/**
 * Row actions from the page, done the way Payload's row menu does them,
 * through the form: `moveFieldRow`, `DUPLICATE_ROW`, `removeFieldRow` and
 * `addFieldRow`. Adding a block opens Payload's blocks drawer to pick one.
 * `move` moves a row dragged on the page, as Payload's drag and drop does.
 * `onDone` gets the path of the row to show afterwards (the moved row, the
 * copy, the new row), or null when the row was removed.
 */
export const useRowActions = (onDone: (path: null | string) => void) => {
  const { addFieldRow, dispatchFields, getField, moveFieldRow, removeFieldRow, setModified } =
    useForm()
  const { config } = useConfig()
  const { openModal } = useModal()
  const { t } = useTranslation()
  const drawerSlug = useDrawerSlug('vellum-blocks')
  const [adding, setAdding] = useState<Adding | null>(null)

  const move = useCallback(
    (list: RowList, rowIndex: number, to: number) => {
      moveFieldRow({ moveFromIndex: rowIndex, moveToIndex: to, path: list.path })
      onDone(`${list.path}.${to}`)
    },
    [moveFieldRow, onDone],
  )

  const perform = useCallback(
    (list: RowList, rowIndex: number, action: RowAction) => {
      const { path } = list
      switch (action) {
        case 'add':
          if (list.field.type === 'blocks') {
            setAdding({ list: list as Adding['list'], rowIndex: rowIndex + 1 })
            openModal(drawerSlug)
            return
          }
          addFieldRow({ path, rowIndex: rowIndex + 1, schemaPath: list.schemaPath })
          onDone(`${path}.${rowIndex + 1}`)
          return
        case 'duplicate':
          // As Payload's blocks and array fields duplicate a row.
          dispatchFields({ type: 'DUPLICATE_ROW', path, rowIndex })
          setModified(true)
          onDone(`${path}.${rowIndex + 1}`)
          return
        case 'moveDown':
        case 'moveUp':
          move(list, rowIndex, action === 'moveUp' ? rowIndex - 1 : rowIndex + 1)
          return
        case 'remove':
          removeFieldRow({ path, rowIndex })
          onDone(null)
      }
    },
    [addFieldRow, dispatchFields, drawerSlug, move, onDone, openModal, removeFieldRow, setModified],
  )

  let drawer: null | React.ReactNode = null
  if (adding) {
    const { field, path, schemaPath } = adding.list
    // The blocks the field offers here, after its `filterOptions`, as Payload's blocks field lists them.
    const filter = getField(path)?.blocksFilterOptions
    const blocksMap: Record<string, ClientBlock> = config.blocksMap ?? {}
    const blocks = blocksOf(field, blocksMap).filter(
      (block) => !filter || filter.includes(block.slug),
    )
    drawer = (
      <BlocksDrawer
        // The drawer closes itself once a block is picked.
        addRow={(rowIndex, blockType) => {
          addFieldRow({ blockType, path, rowIndex, schemaPath })
          onDone(`${path}.${rowIndex}`)
        }}
        addRowIndex={adding.rowIndex}
        blocks={blocks}
        drawerSlug={drawerSlug}
        labels={{ plural: t('fields:blocks'), singular: t('fields:block'), ...field.labels }}
      />
    )
  }

  return { drawer, move, perform }
}
