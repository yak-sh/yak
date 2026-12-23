// A search saved as a board keeps its query, view and columns; a board opens
// on the view it remembers.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  boardView,
  columnsChange,
  droppedSearch,
  saveChanges,
  searchOf,
  searchPath,
  viewChange,
} from './boards.ts'
import type { Ent } from './types.ts'

let board = (view?: string): Ent =>
  ({ eid: 'b', board: { eid: 'b', query: '.goal', view } }) as unknown as Ent

test("a search's address carries its view and columns, there and back", () => {
  for (
    let s of [
      { query: '.goal', view: 'Table', columns: [] },
      { query: '.goal !done', view: 'Grid', columns: [] },
      { query: '.task', view: 'List', columns: [] },
      { query: '.goal', view: 'Table', columns: ['doc', 'goal'] },
    ]
  ) assertEquals(searchOf(searchPath(s)), s)
})

test("a dropped link is a search only on one of this graph's origins", () => {
  let origin = 'https://tasks.test'
  let ours = [origin, 'https://public.test']
  assertEquals(droppedSearch(`${origin}/?.goal&v=Grid`, ours), {
    query: '.goal',
    view: 'Grid',
    columns: [],
  })
  assertEquals(
    droppedSearch(`# a comment\nhttps://public.test/?.goal`, ours)?.query,
    '.goal',
  )
  for (
    let text of ['', 'https://else.test/?.goal', `${origin}/T-1`, 'not a url']
  ) assertEquals(droppedSearch(text, ours), undefined, text)
})

test('saving writes a board named as typed, or by its query', () => {
  let s = { query: '.goal', view: 'Grid', columns: [] }
  assertEquals(saveChanges('b', s, ' Goals '), [
    { eid: 'b', name: 'board', comp: { query: '.goal', view: 'Grid' } },
    { eid: 'b', name: 'doc', comp: { title: 'Goals' } },
  ])
  assertEquals(
    saveChanges('b', { ...s, columns: ['doc'] }, '', true),
    [
      {
        eid: 'b',
        name: 'board',
        comp: { query: '.goal', view: 'Grid', columns: ['doc'] },
      },
      { eid: 'b', name: 'doc', comp: { title: '.goal' } },
      { eid: 'b', name: 'favorite', comp: {} },
    ],
  )
})

test('a board opens on the view asked, else the one it remembers, else its first', () => {
  let tabs = ['Board', 'List', 'Table', 'Grid', 'Full']
  assertEquals(boardView(board(), tabs), 'Board')
  assertEquals(boardView(board('Grid'), tabs), 'Grid')
  assertEquals(boardView(board('Grid'), tabs, 'Full'), 'Full')
  assertEquals(boardView(board('Gone'), tabs), 'Board')
})

test('a project opens on its list, ahead of what else it is', () => {
  let project = { ...board(), project: { eid: 'b' } } as Ent
  let tabs = ['Topic', 'List', 'Board']
  assertEquals(boardView(project, tabs), 'List')
  assertEquals(boardView(project, tabs, 'Topic'), 'Topic')
})

test('a board remembers a results view chosen on it, never a page about it', () => {
  assertEquals(viewChange(board('List'), 'Grid'), {
    eid: 'b',
    name: 'board',
    comp: { view: 'Grid' },
  })
  assertEquals(viewChange(board('Grid'), 'Grid'), undefined)
  assertEquals(viewChange(board('Grid'), 'Full'), undefined)
  assertEquals(columnsChange(board(), []).comp, { columns: null })
})
