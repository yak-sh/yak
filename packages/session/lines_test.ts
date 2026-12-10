import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/render'
import { render } from '@yaks/text'
import { loadVocab } from '@yaks/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { sessionDoc } from './comp.ts'
import { sessionViews } from './lines.ts'
import { asks } from './name.ts'
import { define } from '@yaks/render'
import { views as genericViews } from '@yaks/render/views'
import { views as processViews } from '@yaks/process/views'
import { processDoc } from '@yaks/process/vocab'

let vocab = loadVocab([sessionDoc, toolsDoc, provenanceDoc, processDoc])
let body = 'x'.repeat(100) + '\nchild final output'
let entry = {
  entity: { eid: 'e' },
  entry: { session: 's', seq: 1 },
  content: { body },
}

test('Line full retains multiline prose; the default stays a compact preview', () => {
  let compact = render(sessionViews, entry, 'Line', vocab, {}, 'plain')
  let full = render(sessionViews, entry, 'Line', vocab, { full: true }, 'plain')
  assert(compact.endsWith('x'.repeat(70)))
  assertEquals(compact.includes('child final output'), false)
  assert(full.endsWith(body))
})

test('Body omits metadata but retains resolved target and full prose', () => {
  let call = { ...entry, call: { to: 'tool' } }
  assertEquals(
    render(sessionViews, call, 'Body', vocab, {
      full: true,
      names: { tool: 'shell' },
    }, 'plain'),
    '→ shell ' + body,
  )
  assertEquals(
    render(
      sessionViews,
      entry,
      'Body',
      vocab,
      { full: true },
      'plain',
    ),
    body,
  )
})

test('a session’s line is the word that reaches it, and no status it lacks', () => {
  let tile = (b: Bundle) =>
    render(sessionViews, b, 'Tile', vocab, { id: () => 'S-3' }, 'plain')
  let named = { entity: { eid: 's', num: 3 }, session: { id: 'abc' } }
  assertEquals(tile(named), 'S-3')
  assertEquals(
    tile({ ...named, session: { id: 'abc', status: 'running' } }),
    'S-3: running',
  )
  // Unnumbered, it is its runner's own id, which every session tool takes.
  assertEquals(tile({ entity: { eid: 's' }, session: { id: 'abc' } }), 'abc')
})

test('words said in a transcript, in a list, are who said them, when, where, and the passage', () => {
  let said = {
    ...entry,
    content: { body: `${'filler words '.repeat(30)}results run miles long` },
    created: { by: 'jeff', at: '2026-10-23T18:26:21Z' },
  }
  let ctx = {
    name: (eid: string) => ({ jeff: 'Jeff', s: 'S-3' })[eid] ?? eid,
    when: () => '2 hours ago',
    words: ['miles'],
  }
  let tile = (b: Bundle) => render(sessionViews, b, 'Tile', vocab, ctx, 'plain')
  assertEquals(
    tile(said),
    'Jeff · 2 hours ago · in S-3 …filler words filler words filler words ' +
      'filler words results run miles long',
  )
  assertEquals(
    tile({ ...said, result: { call: 'c' } }).startsWith(
      'Jeff · tool result · 2 hours ago · in S-3',
    ),
    true,
  )
})

test('a session’s Title is what it works on, never the command that launched it', () => {
  let views = define([...processViews.renderers, ...sessionViews.renderers])
  let s = {
    entity: { eid: 's1' },
    session: { id: 's1' },
    process: { command: 'claude -p --append-system-prompt # persona' },
  }
  let task = { entity: { eid: 't1' }, doc: { title: 'Fix the cake' } }
  let title = (answers: Record<string, Bundle[]>) =>
    render(views, s, 'Title', vocab, {
      id: () => '#s1',
      query: (q: string) => answers[q],
    }, 'plain')
  assertEquals(title({ [asks('s1').claim]: [task] }), 'Fix the cake')
  assertEquals(title({}), '#s1')
})

test('a reference to an operator names the recipient independently of their work history', () => {
  let views = define([...sessionViews.renderers, ...genericViews.renderers])
  let session = { entity: { eid: 's1' }, session: { id: 's1', operator: true } }
  let task = { entity: { eid: 't1' }, doc: { title: 'Fix the cake' } }
  let ctx = {
    id: () => 'S-3',
    query: (q: string) => q == asks('s1').work ? [task] : [],
  }
  let reference = (b: Bundle) =>
    render(views, b, 'Reference.Inline', vocab, ctx, 'plain')
  assertEquals(reference(session), 'S-3')
  assertEquals(
    reference({ ...session, doc: { title: 'TaskMaster' } }),
    'TaskMaster',
  )
  assertEquals(reference({ ...session, session: { id: 's1' } }), 'Fix the cake')
  assertEquals(
    render(views, session, 'Title', vocab, ctx, 'plain'),
    'Fix the cake',
  )
})
