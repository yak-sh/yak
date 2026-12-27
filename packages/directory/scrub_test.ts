// What was erased since a backup's cut, out of a staged directory and an app's
// store, over the directory's own rules and rows in memory.
import { omitting } from '@yaks/backup/exclusions'
import type { Address } from '@yaks/backup/exclusions'
import { browserRevision, savedId } from '@yaks/browser/managed-identity'
import { vaultEids } from '@yaks/connections'
import { docs as connections } from '@yaks/connections/vocab'
import { docs as docs_ } from '@yaks/doc/vocab'
import { domainsDoc } from '@yaks/domains/vocab'
import { draftDoc } from '@yaks/draft/vocab'
import { edgeDoc } from '@yaks/edge/vocab'
import { effectDoc, effects } from '@yaks/effects'
import { gitDoc } from '@yaks/git/vocab'
import { type Bundle, dead, type Graph, graph } from '@yaks/graph'
import { attributionDoc } from '@yaks/identity/vocab'
import { spineDoc } from '@yaks/kernel/vocab'
import { keyId } from '@yaks/mail/mail-senders'
import { mcpDoc } from '@yaks/mcp-client/vocab'
import { docs as personaDocs } from '@yaks/persona/vocab'
import { phoneDoc } from '@yaks/phone/vocab'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { platformDoc } from '@yaks/platform/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { ram } from '@yaks/ram'
import { secretsDoc } from '@yaks/secrets/vocab'
import { bare } from '@yaks/store/lent'
import { equal, ok, test, throws } from '@yaks/testing'
import { loadVocab, pick, type VocabDoc } from '@yaks/vocab'
import { directoryComputed } from './directory-derived.ts'
import { plugins } from './directory-graph.ts'
import { docs as directoryDocs } from './directory-vocab.ts'
import { outbox } from './erasure-outbox.ts'
import { erasedSecrets, scrubDirectory, scrubStore } from './scrub.ts'

// Each word once: the directory's own reading of a shared one wins, and one
// that only extends a word leaves its base to be declared.
let once = (docs: VocabDoc[]) => {
  let seen = new Set<string>()
  return docs.map((doc) => {
    let names = Object.keys(doc.$defs ?? {}).filter((n) => !seen.has(n))
    for (let name of names) {
      if (!doc.$defs![name].extends) seen.add(name)
    }
    return pick(doc, names)
  })
}
let personaDoc = personaDocs.find((d) => d.$defs?.person)!
let vocab = loadVocab(once([
  spineDoc,
  ...directoryDocs,
  platformDoc,
  pick(personaDoc, ['person']),
  edgeDoc,
  domainsDoc,
  phoneDoc,
  secretsDoc,
  ...connections,
  mcpDoc,
  gitDoc,
  attributionDoc,
  draftDoc,
  ...docs_,
  provenanceDoc,
  effectDoc,
]))

let NOW = Date.parse('2026-12-26T00:00:00Z')
let omitted = (addresses: Address[], through = 7) => ({
  addresses,
  through,
  omits: omitting(addresses),
})
let named = (kind: string, ...ids: string[]) => ids.map((id) => ({ kind, id }))

let row = (eid: string, comps: Record<string, unknown>) =>
  ({ entity: { eid }, ...comps }) as Bundle
let person = (eid: string) =>
  row(eid, { person: {}, email: { address: `${eid}@example.com` } })
let seat = (space: string, who: string, role = 'owner') =>
  row(`${space}-${who}`, { member: { space, person: who, role } })
let app = (eid: string, space: string) =>
  row(eid, { app: { space, slug: eid, access: 'public', version: 1 } })

// Ann owns `home`, which stands, and `gone`, which Bob shares.
let base = [
  person('ann'),
  person('bob'),
  row('home', { space: { slug: 'home', store: 'home' } }),
  row('gone', { space: { slug: 'gone', store: 'gone-1' } }),
  seat('home', 'ann'),
  seat('gone', 'ann'),
  seat('gone', 'bob', 'editor'),
  app('notes', 'home'),
  app('lists', 'gone'),
]

let directory = async (...rows: Bundle[]) => {
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: directoryComputed }),
    plugins: [
      ...plugins(undefined, { store: bare(PLATFORM_STORE, {}) }),
      effects(vocab, { defer: true }),
    ],
  })
  for (let b of [...base, ...rows]) await g.apply([b], { trusted: true })
  return g
}

let live = async (g: Graph, eids: string[]) =>
  (await g.get(eids)).filter((b) => !dead(b)).map((b) => b.entity.eid)
    .toSorted()
let saved = async (g: Graph, eids: string[]) =>
  (await g.storage.trash!(eids)).length
let one = async (g: Graph, eid: string, comp: string) =>
  (await g.get([eid]))[0]?.[comp] as Record<string, unknown> | undefined
let state = async (g: Graph) =>
  JSON.stringify([await g.read('.entity'), await g.storage.trash!()])

// Scrub, then again, which must change nothing.
let scrubbed = async (g: Graph, addresses: Address[]) => {
  let out = await scrubDirectory(g, omitted(addresses), NOW)
  let before = await state(g)
  equal(await scrubDirectory(g, omitted(addresses), NOW + 1000), out)
  equal(await state(g), before)
  return out
}

test('an erased space goes with its apps, line and zone, and others stay', async () => {
  let g = await directory(
    row('host', { hostname: { name: 'gone.com', space: 'gone' } }),
    row('zone', { domain_zone: { name: 'gone.com', space: 'gone' } }),
    row('line', { phone_line: { number: '+1555', via: 'v', space: 'gone' } }),
    row('release', { phone_release: { line: 'line', permanent: true } }),
  )
  await scrubbed(g, [...named('space', 'gone'), ...named('app', 'lists')])
  let all = ['gone', 'lists', 'gone-ann', 'gone-bob', 'host', 'zone', 'line']
  equal(await live(g, [...all, 'release']), [])
  equal(await saved(g, [...all, 'release']), 0)
  equal(await live(g, ['ann', 'home', 'notes']), ['ann', 'home', 'notes'])
})

test('a domain an erased space bought is kept for its owner', async () => {
  let g = await directory(
    row('order', {
      domain_order: { name: 'kept.com', space: 'gone', live: true },
      domain_registered: { expires: '2027-06-01T00:00:00Z' },
    }),
    row('kept', {
      hostname: { name: 'www.kept.com', space: 'gone', serves: 'lists' },
    }),
  )
  await scrubbed(g, [...named('space', 'gone'), ...named('app', 'lists')])
  equal(await live(g, ['order', 'kept']), ['kept', 'order'])
  equal((await one(g, 'order', 'domain_unplaced'))?.person, 'ann')
  let host = await one(g, 'kept', 'hostname')
  equal([host?.space ?? null, host?.serves ?? null], [null, null])
})

test('an app the exclusions do not name had moved, and stays', async () => {
  let g = await directory()
  let out = await scrubbed(g, named('space', 'gone'))
  equal(out.unplaced, ['lists'])
  let held = await one(g, 'lists', 'app')
  equal([held?.files, held?.store], ['gone-1/lists', 'gone/lists'])
})

test("an erased app's hostname stays with its space", async () => {
  let g = await directory(
    row('host', { hostname: { name: 'notes.com', serves: 'notes' } }),
  )
  await scrubbed(g, named('app', 'notes'))
  equal(await live(g, ['notes', 'host', 'home']), ['home', 'host'])
  equal(await saved(g, ['notes']), 0)
  equal((await one(g, 'host', 'hostname'))?.space, 'home')
})

test('an erased person takes their sign-ins and visits', async () => {
  let g = await directory(
    row('signed', { browser_session: { person: 'bob' } }),
    row('linked', { standing_link: { person: 'bob' } }),
    row('browser', { browser: { by: 'bob' } }),
    row('visited', {
      edge: { from: 'browser', to: 'notes' },
      visit: { store: 'home/notes/visit', blobs: '.visits/v/' },
    }),
  )
  await scrubbed(g, named('person', 'bob'))
  let all = ['bob', 'gone-bob', 'signed', 'linked']
  equal(await live(g, all), [])
  equal(await saved(g, all), 0)
  equal(await one(g, 'visited', 'visit'), undefined)
  equal(await live(g, ['gone', 'ann']), ['ann', 'gone'])
})

test('a space keeps an owner when its last one was erased', async () => {
  let g = await directory(
    row('home-bob', {
      member: { space: 'home', person: 'bob', role: 'editor' },
    }),
  )
  await scrubbed(g, named('person', 'ann'))
  equal(await live(g, ['ann', 'home-ann', 'gone-ann']), [])
  equal((await one(g, 'gone-bob', 'member'))?.role, 'owner')
  equal((await one(g, 'home-bob', 'member'))?.role, 'owner')
})

test('an erased number is worn by nothing', async () => {
  let line = (eid: string, number: string) =>
    row(eid, { phone_line: { number, via: 'v', space: 'home' } })
  let g = await directory(
    line('l1', '+1555'),
    line('l2', '+1666'),
    row('release', { phone_release: { line: 'l1', permanent: true } }),
    row('notes', { phone: { number: '+1555' } }),
  )
  await scrubbed(g, named('number', 'l1'))
  equal(await live(g, ['l1', 'l2', 'release']), ['l2'])
  equal(await one(g, 'notes', 'phone'), undefined)
})

test('an erased hostname leaves no redirect to it, nor its zone', async () => {
  let g = await directory(
    row('www', { hostname: { name: 'www.a.com', space: 'home' } }),
    row('bare', {
      hostname: { name: 'a.com', space: 'home', to: 'www.a.com' },
    }),
    row('zone', { domain_zone: { name: 'a.com', space: 'home' } }),
  )
  await scrubbed(g, [
    ...named('hostname', 'www'),
    ...named('domain_zone', 'zone'),
  ])
  equal(await live(g, ['www', 'bare']), ['bare'])
  equal((await one(g, 'bare', 'hostname'))?.to ?? null, null)
  equal(await one(g, 'zone', 'domain_zone'), undefined)
  equal(await saved(g, ['www', 'zone']), 0)
})

test('what was already deleted at the cut loses its saved copies', async () => {
  let g = await directory()
  await g.apply([row('gone', { tombstone: {} })], { trusted: true })
  ok(await saved(g, ['lists']))
  await scrubbed(g, named('space', 'gone'))
  equal(await saved(g, ['gone', 'lists', 'gone-bob']), 0)
})

test("an erased app's server-owned rows go, even if it died before the cut", async () => {
  let rows = [
    row('file', { written: { app: 'lists', path: 'index.html' } }),
    row('draft', { app_draft: { app: 'lists' } }),
    row('other', { written: { app: 'notes', path: 'index.html' } }),
  ]
  let g = await directory(...rows)
  await scrubbed(g, named('app', 'lists'))
  equal(await live(g, ['file', 'draft', 'other']), ['other'])
  equal(await saved(g, ['file', 'draft']), 0)

  let before = await directory(...rows)
  await before.apply([row('gone', { tombstone: {} })], { trusted: true })
  await scrubbed(before, named('space', 'gone'))
  equal(await live(before, ['lists', 'file', 'draft', 'other']), ['other'])
})

test('a moved app keeps its rows as its old space goes', async () => {
  let g = await directory(
    row('file', { written: { app: 'lists', path: 'index.html' } }),
  )
  await scrubbed(g, named('space', 'gone'))
  equal(await live(g, ['lists', 'file']), ['file', 'lists'])
})

test('the outbox goes on from the last exclusion read', async () => {
  let g = await directory()
  await scrubDirectory(g, omitted([], 9), NOW)
  let box = outbox({
    read: (q) => g.read(q),
    apply: (rows) => g.apply(rows, { trusted: true }),
  })
  equal((await box.cut('d')).through, 9)
})

test('the vault rows of what was erased are named, and nothing is written', async () => {
  let g = await directory(
    row('theirs', { connection: { integration: 'x', owner: 'gone' } }),
    row('own', { connection: { integration: 'x', owner: 'bob' } }),
    row('stays', { connection: { integration: 'x', owner: 'home' } }),
    row('host', {
      hostname: { name: 'gone.com', space: 'gone' },
      mail_domain: { name: 'gone.com' },
    }),
  )
  let before = await state(g)
  let out = await erasedSecrets(g, omitted(named('space', 'gone')), NOW)
  equal(await state(g), before)
  for (let eid of vaultEids('theirs')) ok(out.has(eid))
  ok(out.has(keyId('gone.com')))
  ok(out.has(savedId(browserRevision('own', { space: 'gone', person: 'bob' }))))
  ok(!out.has('own'))
  ok(!out.has('stays'))
})

test('an unknown kind is refused', async () => {
  let g = await directory()
  let odd = omitted(named('planet', 'mars'))
  await throws(() => scrubDirectory(g, odd, NOW), 'planet')
  await throws(() => erasedSecrets(g, odd, NOW), 'planet')
  await throws(() => scrubStore(g, 'notes', odd), 'planet')
})

test("an app's store loses the rows named under it alone", async () => {
  let words = loadVocab([{
    $defs: {
      entity: { component: true, properties: { eid: { type: 'string' } } },
      note: { component: true, properties: {} },
      blob: { component: true, properties: { bytes: { type: 'number' } } },
      attachment: {
        component: true,
        properties: {
          blob: { type: 'string', ref: 'entity', death: 'cascade' },
        },
      },
    },
  }])
  let g = graph({ vocab: words, storage: ram(words) })
  await g.apply([
    row('r1', { note: {} }),
    row('r2', { note: {} }),
    row('ab', { blob: { bytes: 1 } }),
    row('use', { attachment: { blob: 'ab' } }),
  ])
  let gone = omitted([
    ...named('row', 'notes/r1', 'lists/r2'),
    ...named('upload', 'notes/ab'),
  ])
  let out = await scrubStore(g, 'notes', gone)
  equal(out.uploads, ['ab'])
  equal(await live(g, ['r1', 'r2', 'ab', 'use']), ['r2'])
  equal(await saved(g, ['r1', 'ab', 'use']), 0)
  let before = await state(g)
  await scrubStore(g, 'notes', gone)
  equal(await state(g), before)
})
