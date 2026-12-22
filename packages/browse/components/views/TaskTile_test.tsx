/** @jsxImportSource react */
// A task tile owns the frame; its facts come through the shared Meta view.
import { test } from '@yaks/testing'
import '../../testing.ts'
import type { ReactElement } from 'react'
import { assertEquals } from '@std/assert'
import { type Ent } from '../../types.ts'
import { TileSlot } from '../Tile.tsx'
import { Blocking, TaskTile } from './TaskTile.tsx'

type Part = ReactElement<{ children?: unknown; name?: string }>
let children = (v: Part) =>
  (Array.isArray(v.props.children) ? v.props.children : [v.props.children])
    .flat().filter(Boolean) as Part[]

test('task tile draws a row’s facts through the registry, then what it blocks', () => {
  let e: Ent = {
    eid: 'task',
    num: 1,
    kind: 'task',
    doc: { eid: 'task', title: 'One row', body: '' },
    task: { eid: 'task', status: 'open' },
    filed: { eid: 'task', priority: 0 },
    refs: [],
    kids: [],
  }

  let before = <span>before</span>
  let after = <span>after</span>
  let body = <span>matched body</span>
  let title = <mark>row</mark>
  let opened = 0
  let tile = TaskTile({
    e,
    slots: { before, title, body, after },
    onOpen: () => opened++,
  })
  let parts = children(tile)
  let meta = parts[3]
  let props = meta.props as unknown as Record<string, unknown>
  assertEquals(tile.props.mod, ['task', 'dense'])
  assertEquals(parts[0].type === TileSlot, true)
  assertEquals(parts[0].props.children, before)
  assertEquals(parts[2].props.children, title)
  assertEquals(props.eid, 'task')
  assertEquals(props.view, 'Meta')
  assertEquals(props.row, true)
  assertEquals(props.id, undefined)
  let tail = props.children as Part
  assertEquals(tail.type === TileSlot, true)
  assertEquals(tail.props.children, after)
  assertEquals(parts[4].type === Blocking, true)
  assertEquals(parts[5].type === TileSlot, true)
  assertEquals(
    (parts[5].props as unknown as Record<string, unknown>).name,
    'body',
  )
  assertEquals(parts[5].props.children, body)
  tile.props.onClick({ metaKey: true } as MouseEvent)
  assertEquals(opened, 1)
})
