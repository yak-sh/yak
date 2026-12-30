import { storage } from '@yaks/durable-object'
import { effectDoc } from '@yaks/effects'
import { fileDoc } from '@yaks/file/vocab'
import {
  type Actor,
  type Bundle,
  type Comp,
  graph,
  identityEid,
  signed,
} from '@yaks/graph'
import { readDeletions } from '@yaks/graph/trash'
import { modelDoc } from '@yaks/model'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import { sessionDoc } from '@yaks/session/vocab'
import { sessionDerived } from '@yaks/session/status'
import { equal, test } from '@yaks/testing'
import { assertThrows } from '@std/assert'
import { Denied, memberDoc, memberKeywords, personal } from './mod.ts'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab, pick, type VocabDoc } from '@yaks/vocab'
import { durable } from '../durable-object/testing.ts'
import { sessionAccess } from './app-session-access.ts'
import type { Vouch } from './app-authority.ts'
import { instrumentEid } from '@yaks/platform/instrument'
import apps from '@yaks/platform/vocab/apps.vocab.json' with { type: 'json' }

// An app's own words: a transcript wearing `talk` is one person's.
let mine: VocabDoc = {
  $defs: {
    talk: {
      component: true,
      type: 'object',
      personal: 'by',
      properties: { by: { type: 'string', ref: 'entity', death: 'keep' } },
    },
  },
}
let vocab = loadVocab([
  sessionDoc,
  toolsDoc,
  modelDoc,
  fileDoc,
  effectDoc,
  provenanceDoc,
  memberDoc,
  mine,
  pick(apps as VocabDoc, ['session_access']),
], [memberKeywords])
let M = identityEid('model', ['fake'])

// A transcript an app's builder ran, listed by its source to a person in the
// app's Durable Object, where workerd refuses an expression past 100 deep:
// each entry its status reads is screened as the person sees it, through the
// transcript it belongs to (bug 8e1fd922).
test("a person lists an app's transcripts by their source with their status", () => {
  let s = storage(durable(), vocab, { derived: sessionDerived(vocab) })
  s.install()
  let g = graph({
    storage: s,
    vocab,
    plugins: [sessionAccess('app', () => undefined)],
  })
  let entry = (eid: string, seq: number, rest: Record<string, Comp>) => ({
    ...rest,
    entity: { eid },
    entry: { session: 'run', seq },
  })
  g.apply([
    { entity: { eid: 'ada' }, session: {} },
    { entity: { eid: 'book' }, session: {} },
    { entity: { eid: M }, model: { name: 'fake' } },
    { entity: { eid: 'run' }, session: { source: 'book' } },
    { entity: { eid: 'hers' }, session: {}, session_access: { reader: 'ada' } },
  ], { trusted: true })
  g.apply([
    entry('ask', 1, { content: { body: 'draw' }, using: { model: M } }),
    entry('said', 2, { content: { body: 'done' }, output: { source: 'run' } }),
  ], { trusted: true })
  let rows = g.read('.session.source=book&?session', {
    person: 'ada',
    browsers: ['tab'],
  }) as Bundle[]
  equal(rows.map((b) => [b.entity.eid, typeof (b.session as Comp).status]), [
    ['run', 'string'],
  ])
})

// The app's store as its door leaves it: Ada its owner, Bo its editor, and a
// signed-out visitor at each browser, `tab` and `other`, each writing as
// itself and reading as the door vouched for them.
let app = (() => {
  let s = ram(vocab)
  let level = { ada: 'owner', bo: 'editor', app: 'editor' } as const
  let vouch = (actor: Actor | null | undefined): Vouch | undefined => {
    let { by, via } = actor ?? {}
    return by
      ? { person: by, via: null, level: level[by as 'ada'], title: null }
      : via
      ? { person: null, via, level: null, title: null }
      : undefined
  }
  let g = graph({
    storage: s,
    vocab,
    plugins: [personal(vocab), sessionAccess('app', vouch, vocab)],
  })
  // The people and browsers its rows are created by.
  g.apply(
    ['ada', 'bo', 'app', instrumentEid('tab')].map((eid) => ({
      entity: { eid },
      content: { body: eid },
    })),
    { trusted: true },
  )
  let actor = (who: string): Actor =>
    who in level ? { by: who } : { via: instrumentEid(who) }
  let reader = (who: string) =>
    who in level
      ? { person: who }
      : { person: null, browsers: [instrumentEid(who)] }
  return {
    g,
    reader,
    write: (who: string, rows: Bundle[]) => g.apply(signed(rows, actor(who))),
    seen: (line: string, who: string) =>
      (g.read(whole(line), reader(who)) as Bundle[]).map((b) => b.entity.eid),
  }
})()

// A transcript a visitor started from their browser is theirs: nobody else
// reads it, the app's editors and its other visitors included, and nobody
// else adds a line to it, which would ask a turn in their name.
test("a visitor's transcript is read and added to only from their browser", () => {
  let { write, seen } = app
  write('tab', [
    { entity: { eid: 'visit' }, session: {} },
    { entity: { eid: 'asked' }, entry: { session: 'visit' } },
  ])
  write('tab', [{ entity: { eid: 'more' }, entry: { session: 'visit' } }])
  equal(seen('.entry.session=visit', 'tab').sort(), ['asked', 'more'])
  for (let who of ['bo', 'other']) {
    equal(seen('.entry.session=visit', who), [])
    equal(seen('.entity.eid=visit&.session', who), [])
  }
  assertThrows(
    () =>
      write('ada', [{ entity: { eid: 'hers' }, entry: { session: 'visit' } }]),
    Denied,
  )
})

// What the apply door answers: the rows a write deleted, to those who could
// read them, in a store that keeps no history of what a deleted row held.
test("a write's answer names the deleted lines of a transcript its caller reads", async () => {
  let { g, write, reader } = app
  write('tab', [
    { entity: { eid: 'talk' }, session: {} },
    { entity: { eid: 'line' }, entry: { session: 'talk' } },
  ])
  let made = write('tab', [{ entity: { eid: 'talk' }, $delete: true }])
  let told = async (who: string) => {
    let out = await readDeletions(g, made as Bundle[], reader(who))
    return [out.rows.map((b) => b.entity.eid), out.unread]
  }
  equal(await told('tab'), [['talk', 'line'], 0])
  equal(await told('bo'), [[], 2])
})

// A transcript kept from before audiences were recorded is read by the
// person it was created by, or from the browser it was created from; a row
// outside any transcript a visitor offers is everyone's.
test('kept transcripts are read by their creator, and a shared excerpt by anyone', () => {
  let { g, write, seen } = app
  g.apply([
    { entity: { eid: 'kept' }, session: {}, created: { by: 'bo' } },
    {
      entity: { eid: 'tabbed' },
      session: {},
      created: { via: instrumentEid('tab') },
    },
    { entity: { eid: 'question' }, entry: { session: 'kept' } },
  ], { trusted: true, stamp: false })
  equal(seen('.entity.eid=question', 'bo'), ['question'])
  equal(seen('.entity.eid=question', 'ada'), [])
  equal(seen('.entity.eid=question', 'tab'), [])
  equal(seen('.entity.eid=tabbed&.session', 'tab'), ['tabbed'])
  equal(seen('.entity.eid=tabbed&.session', 'other'), [])
  write('tab', [{ entity: { eid: 'excerpt' }, content: { body: 'Shared' } }])
  equal(seen('.entity.eid=excerpt', 'ada'), ['excerpt'])
})

// An editor's transcript is the app's to read, but one that wears a `personal`
// component is theirs alone, and so are its lines.
test("an editor's personal transcript is read by them alone", () => {
  let { write, seen } = app
  write('bo', [
    { entity: { eid: 'open' }, session: {} },
    { entity: { eid: 'aloud' }, entry: { session: 'open' } },
    { entity: { eid: 'kept-close' }, session: {}, talk: {} },
    { entity: { eid: 'quiet' }, entry: { session: 'kept-close' } },
  ])
  equal(seen('.entry.session=open', 'ada'), ['aloud'])
  equal(seen('.entry.session=kept-close', 'bo'), ['quiet'])
  for (let who of ['ada', 'tab']) {
    equal(seen('.entry.session=kept-close', who), [])
    equal(seen('.entity.eid=quiet', who), [])
  }
})

// An app's own worker reads every transcript its store holds, and retires what
// the app hung on one, such as a schedule's call. The transcript stays its
// reader's: the app adds no line to it, starts no work on it, and neither
// drops nor deletes it.
test("an app takes its own components off a person's transcript, and nothing else", () => {
  let { g, write } = app
  let call = { to: identityEid('tool', ['think']) }
  let eid = 'villager'
  g.apply([
    { entity: { eid }, session: {}, call, created: { by: 'bo' } },
    { entity: { eid: 'told' }, entry: { session: eid }, call },
  ], { trusted: true, stamp: false })
  let refused = (who: string, row: Bundle) =>
    assertThrows(() => write(who, [row]), Denied)
  refused('ada', { entity: { eid }, call: null })
  refused('app', { entity: { eid }, call: { to: M } })
  refused('app', { entity: { eid }, call: null, session: null })
  refused('app', { entity: { eid }, $delete: true })
  refused('app', { entity: { eid: 'told' }, call: null })
  refused('app', { entity: { eid: 'line-in' }, entry: { session: eid } })
  write('app', [{ entity: { eid }, call: null }])
  let [row] = g.storage.get([eid]) as Bundle[]
  equal([!!row.session, row.call ?? null], [true, null])
})
