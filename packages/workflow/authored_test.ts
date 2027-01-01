// A person's step in a store of people with different rights: it reads what its
// author reads and writes what its author may write, when it runs.
import { equal, ok, test, throws } from '@yaks/testing'
import { type Bundle, type Comp, graph, type Plugin } from '@yaks/graph'
import { absent, and, eq, or, whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import { kernelDoc } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { loadVocab } from '@yaks/vocab'
import { effectDoc, effects } from '@yaks/effects'
import { docDoc } from '@yaks/doc/vocab'
import { edgeDoc, edgeKeywords, edges, link } from '@yaks/edge'
import { handlers, workflowDoc, workflows } from './mod.ts'
import { runs } from './tools.ts'

let word = { type: 'string' }
let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  workflowDoc,
  docDoc,
  effectDoc,
  edgeDoc,
  {
    $defs: {
      private: { component: true, properties: { of: word } },
      grant: { component: true, properties: { access: word } },
      copied: { component: true, properties: { of: word } },
      points: {
        component: true,
        properties: { row: { ...word, ref: 'entity' } },
      },
      entry: { component: true, properties: { session: word } },
      heard: { component: true, properties: {} },
      contains: { component: true, edge: true },
    },
  },
], [edgeKeywords])

// ada owns the store and bea edits it. Only an owner writes a `grant`, and a
// `private` row is shown to whom it is of.
let world = async () => {
  let seats = new Map([['ada', 'owner'], ['bea', 'editor']])
  let rights: Plugin = {
    name: 'rights',
    scope: ({ opts: { person } }) =>
      person
        ? { entity: and(or(absent('private'), eq('private.of', person))) }
        : undefined,
    hooks: {
      precondition: (bundles, _tx, _err, context) => {
        if (context?.trusted) return bundles
        let seat = seats.get(String(bundles.find((b) => b.$actor)?.$actor?.by))
        if (!seat || bundles.some((b) => b.grant) && seat != 'owner') {
          throw new Error('not theirs to write')
        }
        return bundles
      },
    },
  }
  let failed: string[] = []
  let fx = effects(vocab, {
    tries: 1,
    write: (b) => g.apply(b, { trusted: true }),
    report: (e) => void failed.push(String(e)),
  })
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: [
      edges(vocab),
      workflows(undefined, { authored: true }),
      rights,
      fx,
    ],
  })
  fx.handle(handlers(vocab, {
    authored: true,
    as: (by) =>
      seats.has(by)
        ? {
          read: (q) => g.read(q, { person: by }),
          write: (b) => g.apply(b.map((x) => ({ ...x, $actor: { by } }))),
        }
        : null,
  }))
  await g.apply(
    ['ada', 'bea'].map((eid) => ({ entity: { eid }, doc: { title: eid } })),
    { trusted: true },
  )
  let by = async (who: string, ...rows: Bundle[]) => {
    await g.apply(rows.map((b) => ({ ...b, $actor: { by: who } })))
    await fx.work(g).catch(() => {})
  }
  let all = (q: string) => g.read(whole(q)) as Promise<Bundle[]>
  return { g, by, all, seats, failed }
}
let step = (match: string, write: object[], when = 'commit'): Bundle => ({
  entity: { eid: 's' },
  step: { match, write, when },
})
let note = (eid: string, more = {}): Bundle => ({
  entity: { eid },
  doc: { title: 'note', body: eid },
  ...more,
})
let NOTE = '$d .doc.title=note'
let copy = [{ entity: { eid: '$c' }, copied: { of: '$d' } }]
let grant = [{ entity: { eid: '$c' }, grant: { access: 'owner' } }]

for (let when of ['write', 'commit']) {
  test(`a member's ${when} step writes as them, whoever sets it off or it names`, async () => {
    let { by, all } = await world()
    await by('bea', step(NOTE, [{ ...copy[0], $actor: { by: 'ada' } }], when))
    await by('ada', note('n'))
    let rows = await all('.copied&?created')
    equal(rows.map((b) => (b.created as Comp).by), ['bea'])
  })

  test(`an editor's ${when} step writes no grant, and refuses nobody's write`, async () => {
    let { by, all, failed } = await world()
    await by('bea', step(NOTE, grant, when))
    await by('ada', note('n'))
    equal((await all('.grant')).length, 0)
    equal((await all('.doc.title=note')).length, 1)
    ok(failed[0]?.includes('not theirs to write'), failed[0])
  })
}

test("a member's step binds none of another's private rows", async () => {
  let { by, all } = await world()
  await by('bea', step(NOTE, copy))
  await by('ada', note('hers', { private: { of: 'ada' } }), note('open'))
  equal((await all('.copied')).map((b) => (b.copied as Comp).of), ['open'])
})

test("a member's step takes no word of another's private row by reference", async () => {
  let { by, all } = await world()
  await by(
    'bea',
    step('$a .points.row.doc.body=$t', [{
      entity: { eid: '$c' },
      copied: { of: '$t' },
    }]),
  )
  await by('ada', note('hers', { private: { of: 'ada' } }), note('open'))
  await by('ada', { entity: { eid: 'x' }, points: { row: 'hers' } }, {
    entity: { eid: 'y' },
    points: { row: 'open' },
  })
  equal((await all('.copied')).map((b) => (b.copied as Comp).of), ['open'])
})

test("an editor who rewrites an owner's step doesn't act as the owner", async () => {
  let { by, all } = await world()
  await by('ada', step(NOTE, grant))
  await by('ada', note('one'))
  equal((await all('.grant')).length, 1)
  await by('bea', { entity: { eid: 's' }, step: { match: '$d .doc.body=two' } })
  await by('ada', note('two'))
  equal((await all('.grant')).length, 1)
})

test("an editor who runs an owner's step again writes as themself", async () => {
  let { g, by, all } = await world()
  await by(
    'ada',
    { entity: { eid: 'w' }, workflow: {} },
    step(NOTE, grant),
    link('w', 'contains', 's'),
  )
  await by('ada', note('n'))
  let [kase] = await all('.workflow_case')
  let again = (who: string) =>
    runs().workflow_rerun({
      entity: { eid: 'again' },
      call: { args: { step: 's', cases: [kase.entity.eid] } },
      $actor: { by: who },
    }, g)
  await throws(() => again('bea'), 'not theirs to write')
  equal((await all('.grant')).length, 1)
  await again('ada')
  equal((await all('.grant')).length, 2)
})

test('an author who lost their seat writes nothing, and the run says so', async () => {
  let { by, all, seats, failed } = await world()
  await by('bea', step(NOTE, copy))
  seats.delete('bea')
  await by('ada', note('n'))
  equal((await all('.copied')).length, 0)
  ok(failed[0]?.includes('holds no access'), failed[0])
})

let said: [string, object[], boolean][] = [
  ['its own words', [{
    entity: { eid: '$e' },
    entry: { session: 'x' },
    doc: { body: 'Look' },
  }], false],
  ['copied words', [{
    entity: { eid: '$e' },
    entry: { session: 'x' },
    doc: { body: '$w' },
  }], true],
  ['copied words in a second bundle', [
    { entity: { eid: '$e' }, entry: { session: 'x' } },
    { entity: { eid: '$e' }, doc: { body: '$w' } },
  ], true],
  ['copied words called unheard', [
    {
      entity: { eid: '$e' },
      entry: { session: 'x' },
      doc: { body: '$w' },
      heard: null,
    },
  ], true],
  [
    'the row itself',
    [{ entity: { eid: '$d' }, entry: { session: 'x' } }],
    true,
  ],
]
for (let [what, write, heard] of said) {
  test(`a line made of ${what} is ${heard ? '' : 'not '}heard`, async () => {
    let { by, all } = await world()
    await by('bea', step('$d .doc.title=note .doc.body=$w', write))
    await by('ada', note('n'))
    let rows = await all('.entry&?heard')
    equal(rows.map((b) => !!b.heard), [heard])
  })
}
