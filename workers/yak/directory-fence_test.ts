// Real directory Store mutations, with a separate durable serving-copy core
// behind an asynchronous RPC-shaped door. No Store state is shared with it.
import { FILED } from '@yaks/api/headers'
import { handoff } from '@yaks/durable-object/rewind'
import { driver } from '@yaks/durable-object/sql'
import { reopen, shut } from '@yaks/directory/unreconciled'
import { KIND } from '@yaks/durable-object/kind'
import { HELD } from '@yaks/workerd/hops'
import { line } from '@yaks/query'
import { backoff } from '@yaks/durable-object'
import { d1 } from '../../packages/d1/testing.ts'
import { memoryBucket } from '@yaks/blob/memory'
import { resolvers } from '@yaks/fp'
import { enqueue } from '@yaks/effects'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { mint as mintEid } from '@yaks/graph/mint'
import { whereaboutsEid } from '@yaks/notify/whereabouts'
import { secretEid } from '@yaks/secrets'
import { storage as sqliteStorage } from '@yaks/sqlite'
import { select, table } from '@yaks/sql'
import {
  cleanup,
  type Clock,
  clock,
  equal,
  ok,
  test,
  until,
} from '@yaks/testing'
import { effectsIn, loadVocab, type VocabDoc } from '@yaks/vocab'
import { doorOf } from '@yaks/store/door'
import { within } from '@yaks/workerd/defects'
import { IDEMPOTENCY } from '@yaks/durable-object/door'
import type { Checkpoint } from '../../packages/durable-object/testing.ts'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { PAGE_PRESENCE } from '@yaks/directory/person-lines'
import { rehearsal, walked } from '@yaks/admin/mover'
import { type Rehearsal } from '@yaks/store/mover'
import { installPair } from '../../packages/workerd/testing.ts'
import {
  COPY,
  EPOCH,
  LOOK,
  LOWERED,
  MEND_PATH,
  RAISING,
  type ServingCopyDoor,
  signedDirectory,
  WRITTEN,
} from '@yaks/directory/directory-copy'
import { fetch as directoryFetch, over, seeding } from './directory.ts'
import type { Env } from './env.ts'
import { takingBells } from '../../packages/effects/testing.ts'
import { bells } from './config.ts'
import { storeWords } from './vocab.ts'
import { Store } from './graph.ts'
import { shapeOf } from './store-schema.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { journalRule, valuesRule } from '@yaks/directory/journal-move'
import { type Rule } from '@yaks/store/mover'
import { graves } from '@yaks/admin/graves'
import {
  PAUSED,
  ServingCopy,
  type ServingCopyState,
  ServingCopyUnavailable,
} from '@yaks/durable-object/serving-copy'
import { db, keep, slot, state } from './testing.ts'
import { mint, spend } from '@yaks/identity/signin'
import { metaKeywords } from '@yaks/store/manifest-words'
import { vaultOf } from '@yaks/connections/vault'

let baseline: {
  open: Checkpoint
  copy: ServingCopyState | undefined
  revision: number
} | undefined

let fixture = async (
  rules: Rule[] = [],
  time?: Clock,
  vault?: ReturnType<typeof d1>,
) => {
  let from = time ? undefined : baseline
  let saved = structuredClone(from?.copy)
  let persistence = {
    read: () => saved,
    write: (next: ServingCopyState) => {
      saved = next
    },
  }
  let core = new ServingCopy({ persistence, clock: time })
  if (from) ok(core.settle(core.revision, from.revision))
  let begins: number[] = [], finishes: number[] = []
  // Each fence raised and each transaction opened, in order.
  let trail: string[] = []
  let beforeBegin = () => Promise.resolve()
  let offered = (revision: number) => revision
  let beforeFinish = (_revision: number) => Promise.resolve()
  let beforeRevision = () => Promise.resolve()
  let beforeSync = () => Promise.resolve()
  let rpc: ServingCopyDoor = {
    begin: async (floor, standing) => {
      let revision = core.begin(floor, standing)
      begins.push(revision)
      trail.push('begin')
      await beforeBegin()
      return offered(revision)
    },
    revision: async () => {
      await beforeRevision()
      return core.revision
    },
    finish: async (revision) => {
      await beforeFinish(revision)
      finishes.push(revision)
      return core.finish(revision)
    },
    settle: (revision, committed) =>
      Promise.resolve(core.settle(revision, committed)),
    put: (...args) => Promise.resolve().then(() => core.put(...args)),
    get: (key) => Promise.resolve().then(() => core.get(key)),
    read: (key) => Promise.resolve().then(() => core.read(key)),
    valid: (revision) => Promise.resolve(core.valid(revision)),
  }
  let ctx = state(PLATFORM_STORE, from?.open ?? true)
  let made = [ctx]
  cleanup(async () => {
    for (let each of made) {
      await each.settled()
      each.storage[Symbol.dispose]()
    }
  })
  // The storage's confirmation that a write is durable.
  Object.assign(ctx.storage, { sync: () => beforeSync() })
  let open = ctx.storage.transactionSync.bind(ctx.storage), depth = 0
  ctx.storage.transactionSync = <T>(body: () => T) => {
    if (!depth) trail.push('tx')
    depth++
    try {
      return open(body)
    } finally {
      depth--
    }
  }
  let store: Store
  let env = {
    CLOCK: time,
    STORE_TRACING: 'off',
    ...vault && {
      VAULT: vault,
      VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
    },
    SERVING_COPY: { idFromName: (name: string) => name, get: () => rpc },
    STORE: {
      idFromName: (name: string) => name,
      get: () => ({ fetch: (req: Request) => store.fetch(req) }),
    },
  } as Partial<Env>
  // Its workers hear each ring, and take what is owed only as `settle` asks, so
  // no claim falls among the transactions a proof counts.
  let bell = {
    fetch: () => Promise.resolve(new Response(null, { status: 202 })),
  }
  Object.assign(
    env,
    Object.fromEntries(Object.values(bells).map((name) => [name, bell])),
  )
  let { UPKEEP: taker } = takingBells(
    Object.values(bells),
    () => store,
    effectsIn(storeWords('directory').docs).map((e) => e.name),
  )
  store = new Store(ctx, env, from ? rules : [])
  let keys: (string | null)[] = []
  let at = metaOf(doorOf((req) => {
    if (req.method == 'POST') keys.push(req.headers.get(IDEMPOTENCY))
    return store.fetch(req)
  }, PLATFORM_STORE))
  let read = (mend = false) =>
    store.fetch(
      new Request(`http://store/query?q=.app${mend ? '&mend=1' : ''}`, {
        headers: {
          'x-store': PLATFORM_STORE,
          [KIND]: 'directory',
          [EPOCH]: '1',
          ...KERNEL,
        },
      }),
    )
  // The app made owes its effects (reward.ts `reward_referral`), and each
  // settles with a directory write that fences: wait them out, so a proof's
  // fences are its own however long they take. On a clock of its own, the
  // pool's pauses between passes are kept on it, so it is moved meanwhile.
  let settle = async () => {
    let took = await taker!.fetch(
      new Request('https://worker/ring', {
        method: 'POST',
        body: JSON.stringify({ kind: 'directory', name: PLATFORM_STORE }),
      }),
    )
    equal(took.status, 202)
    for (;;) {
      let alarm = await ctx.storage.getAlarm()
      if (alarm != null && alarm <= (time?.now() ?? Date.now())) {
        await ctx.storage.deleteAlarm()
        await store.alarm()
      } else if (!ctx.pending.size) return
      await (time?.advance(0) ?? Promise.allSettled([...ctx.pending]))
    }
  }
  if (!from) {
    await at.apply([
      { entity: { eid: 'space' }, space: { slug: 'fence', store: 'fence' } },
      {
        entity: { eid: 'app' },
        app: {
          space: 'space',
          slug: 'page',
          access: 'public',
          store: 'fence/page',
          version: 1,
        },
        doc: { title: 'Before' },
      },
    ], KERNEL)
    await ctx.storage.deleteAlarm()
    await store.alarm()
    await settle()
    if (rules.length) store = new Store(ctx, env, rules)
  }
  let answer = await read()
  let initial = Number(answer.headers.get(EPOCH))
  let body = await answer.text()
  ok(core.put(initial, '.app', body))
  if (!time && !from) {
    await ctx.settled()
    baseline = {
      open: ctx.storage.checkpoint(),
      copy: structuredClone(saved),
      revision: initial,
    }
  }
  begins.length = finishes.length = 0
  return {
    at,
    keys,
    env,
    epoch: () => Number(slot(ctx, 'directory-revision')),
    sql: () => driver(ctx.storage),
    committed: () => ({
      access: db(ctx).query(select({ from: table('app') }))[0].access,
      epoch: slot(ctx, 'directory-revision'),
    }),
    read,
    initial,
    body,
    begins,
    finishes,
    trail,
    settle,
    fetch: (req: Request) => store.fetch(req),
    ask: (path: string, body?: unknown) =>
      store.fetch(
        new Request(`http://store${path}`, {
          method: 'POST',
          headers: {
            'x-store': PLATFORM_STORE,
            [KIND]: 'directory',
            ...KERNEL,
          },
          body: body == null ? undefined : JSON.stringify(body),
        }),
      ),
    // A write as the kernel's door sends one: keyed, so it commits live
    // rather than through the write log (door.ts `storeOf`).
    live: (bundles: unknown) =>
      store.fetch(
        new Request('http://store/apply', {
          method: 'POST',
          headers: {
            'x-store': PLATFORM_STORE,
            [KIND]: 'directory',
            [IDEMPOTENCY]: crypto.randomUUID(),
            ...KERNEL,
          },
          body: JSON.stringify(bundles),
        }),
      ),
    move: () => store.alarm(),
    names: () =>
      db(ctx).query(select({ from: table('sqlite_master') }))
        .map((r) => String(r.name)),
    rows: (name: string) => db(ctx).query(select({ from: table(name) })).length,
    source: (source: VocabDoc, rows: Bundle[]) => {
      let vocab = loadVocab([
        ...shapeOf('directory', null).vocab.docs,
        source,
      ], metaKeywords)
      return graph({ vocab, storage: sqliteStorage(db(ctx), vocab) })
        .apply(rows, { trusted: true, stamp: false })
    },
    // The fenced graph itself, for writes no door serializes.
    graph: async () => (await store.door).graph,
    offer: (fn: typeof offered) => {
      offered = fn
    },
    core: () => core,
    // The copy's fence as it holds it, in memory.
    fence: () => ({
      revision: core.revision,
      blocked: !core.valid(core.revision),
    }),
    onBegin: (fn: typeof beforeBegin) => {
      beforeBegin = fn
    },
    onFinish: (fn: typeof beforeFinish) => {
      beforeFinish = fn
    },
    onRevision: (fn: typeof beforeRevision) => {
      beforeRevision = fn
    },
    onSync: (fn: typeof beforeSync) => {
      beforeSync = fn
    },
    // `unconfirmed`: started for the first time on code that keeps the
    // revision its copy confirmed (directory-copy.ts `fenceTurns`).
    // `moves`: the rules it wakes with, where not the fixture's.
    restartPrimary: ({ unconfirmed = false, moves = rules } = {}) => {
      if (unconfirmed) keep(ctx, 'directory-confirmed', '0')
      store = new Store(ctx, env, moves)
    },
    // The directory's storage as it stands.
    point: async () => {
      await ctx.settled()
      return ctx.storage.checkpoint()
    },
    // The restart a restore asks for starts the directory from `point`.
    wakesAt: (point: Checkpoint) => {
      ctx.abort = () => {
        ctx = state(PLATFORM_STORE, point)
        made.push(ctx)
        store = new Store(ctx, env, rules)
      }
    },
    restart: () => {
      core = new ServingCopy({ persistence })
      store = new Store(ctx, env, rules)
    },
  }
}

// Store/SQLite integration costs several milliseconds even after warm-up.
// Collect observable results outside individual assertion budgets, as other
// Store proof fixtures do. No alternative implementation of g.apply is used.
let proof = async (name: string, run: () => Promise<() => void>) => {
  let verify = await run()
  test(`directory fence: ${name}`, verify)
}
let unavailable = (f: Awaited<ReturnType<typeof fixture>>) => {
  try {
    f.core().get('.app')
    return false
  } catch (error) {
    if (!(error instanceof ServingCopyUnavailable)) throw error
    return true
  }
}
let refusal = async (run: () => Promise<unknown>) => {
  try {
    await run()
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}
let patch = [{ entity: { eid: 'app' }, app: { access: 'private' } }]

await proof(
  'confirming two sealed credentials needs one vault batch and one write fence',
  async () => {
    let db = d1(), batches = 0
    let counted: typeof db = {
      ...db,
      batch: (statements) => (batches++, db.batch(statements)),
    }
    let f = await fixture([], undefined, counted)
    let vault = vaultOf(f.env)
    await vault.read('warm')
    let before = batches
    let names = Array.from(
      { length: 2 },
      () => `test-credential-${crypto.randomUUID()}`,
    )
    let answer = await f.live(names.map((name, i) => ({
      entity: { eid: secretEid(name) },
      secret: { name, value: `test-value-${i}` },
    })))
    if (!answer.ok) throw new Error(await answer.text())
    await answer.body?.cancel()
    let marks = await Promise.all(names.map(async (name) => {
      let eid = secretEid(name)
      let [row] = await f.at.query(
        line`.entity.eid=${eid}&.secret&?provisional`,
      )
      return {
        handle: row?.secret,
        provisional: row?.provisional,
        value: (await vault.read(eid))?.value,
      }
    }))
    let cost = { fences: f.begins.length, batches: batches - before }
    return () =>
      equal({
        status: answer.status,
        marks,
        cost,
      }, {
        status: 200,
        marks: names.map((name, i) => ({
          handle: { name, value: '[set]' },
          provisional: undefined,
          value: `test-value-${i}`,
        })),
        cost: { fences: 1, batches: 1 },
      })
  },
)

// Each hour's first use of every app writes a receipt (@yaks/directory/used); a
// fence for each would hold back every serving check on the platform
// (T-131212).
await proof(
  'a receipt leaves serving checks standing, and a seat still fences them',
  async () => {
    let f = await fixture()
    let answers = [
      (await f.ask('/used', { eid: 'app' })).status,
      (await f.ask('/translated', { eid: 'app', spelling: '.drill!' })).status,
    ]
    let receipts = {
      fences: f.begins.length,
      current: f.core().valid(f.initial),
    }
    await f.at.apply([{ entity: { eid: 'ada' }, person: {} }, {
      entity: { eid: 'seat' },
      member: { space: 'space', person: 'ada', role: 'viewer' },
    }], KERNEL)
    let seat = { fences: f.begins.length, current: f.core().valid(f.initial) }
    return () =>
      equal({ answers, receipts, seat }, {
        answers: [200, 200],
        receipts: { fences: 0, current: true },
        seat: { fences: 1, current: false },
      })
  },
)

await proof(
  'a read-only package call records its answer without a fence',
  async () => {
    let f = await fixture()
    let id = crypto.randomUUID()
    let response = await f.ask('/call', {
      id,
      name: 'connection_list',
      args: { owner: 'space' },
      space: 'space',
    })
    let body = await response.text()
    let [call] = await f.at.query(line`.entity.eid=${id}&.call`)
    let [result] = await f.at.query(line`.result.call=${id}&?content`)
    let fences = f.begins.length
    let current = f.core().valid(f.initial)
    // A content edit is not exempt merely because its row also receives a
    // result component. Only a guarded creation is ledger bookkeeping.
    let content = { body: 'Revised content' }
    let other = crypto.randomUUID()
    let g = await f.graph()
    let refused = await Promise.try(() =>
      g.apply([{
        entity: { eid: 'app' },
        result: { call: id },
        content,
        $was: { entity: { eid: null } },
      }])
    ).then(() => false, (e) => e instanceof Stale)
    let afterRefusal = f.begins.length
    await f.at.apply([{
      entity: { eid: other },
      call: { to: (call.call as Comp).to },
    }], KERNEL)
    await f.at.apply([{
      entity: { eid: 'app' },
      result: { call: other },
      content,
    }], KERNEL)
    let afterEdit = f.begins.length
    return () => {
      ok(response.ok, body)
      equal((call?.call as Comp)?.id, id)
      ok(result?.content)
      equal(fences, 0)
      ok(current)
      ok(refused)
      equal(afterRefusal, 0)
      equal(afterEdit, 1)
    }
  },
)

await proof(
  'socket presence commits without fencing serving checks',
  async () => {
    let f = await fixture()
    let person = 'present'
    await f.source({ $defs: {} }, [{ entity: { eid: person }, person: {} }])
    let undo = installPair()
    try {
      let response = await f.fetch(
        new Request('http://store/person/ws', {
          headers: {
            ...KERNEL,
            'x-store': PLATFORM_STORE,
            [KIND]: 'directory',
            'x-yak-person': person,
            upgrade: 'websocket',
            [PAGE_PRESENCE]: '1',
          },
        }),
      )
      await f.settle()
      let [page] = await f.at.query(
        line`.entity.eid=${whereaboutsEid(person, 'apps')}&.whereabouts`,
      )
      let [discord] = await f.at.apply([{
        entity: { eid: whereaboutsEid(person, 'discord') },
        whereabouts: {
          person,
          channel: 'discord',
          state: 'online',
          at: new Date(0).toISOString(),
        },
      }], KERNEL)
      return () => {
        equal(response.status, 101)
        equal((page?.whereabouts as Comp)?.state, 'open')
        ok(discord.created)
        equal(f.begins.length, 0)
        ok(f.core().valid(f.initial))
      }
    } finally {
      undo()
    }
  },
)

// A receipt moves its app and space in the directory's listings, and marks
// them test once a test account alone seats the space: the index's own words,
// which no serving check reads.
await proof(
  "a receipt's listing marks leave serving checks standing",
  async () => {
    let f = await fixture()
    await f.source({ $defs: {} }, [
      { entity: { eid: 'probe' }, person: {}, test: {} },
      {
        entity: { eid: 'seat' },
        member: { space: 'space', person: 'probe', role: 'owner' },
      },
    ])
    let status = (await f.ask('/used', { eid: 'app' })).status
    let rows = await (await f.graph()).get(['space', 'app'], ['test'])
    let marks = Object.fromEntries(rows.map((r) => [r.entity.eid, r.test]))
    let used = { fences: f.begins.length, current: f.core().valid(f.initial) }
    return () =>
      equal({ status, used, marks }, {
        status: 200,
        used: { fences: 0, current: true },
        marks: { space: { inferred: true }, app: { inferred: true } },
      })
  },
)

// A page opened after a deploy asks for its release's remake (remake.ts
// `ask`), a job row only the directory's alarm reads: asking and marking it
// hold back no serving check, so the page's own directory reads never wait
// on a fence for it in a deploy's first minute.
await proof('asking for a remake leaves serving checks standing', async () => {
  let f = await fixture()
  await f.at.apply([{
    entity: { eid: 'remake' },
    wake: { at: new Date().toISOString(), note: 'Compile this release again' },
    sweep: { kind: 'remake' },
    release_remake: { app: 'app', source: 'source' },
  }], KERNEL)
  await f.at.apply([{
    entity: { eid: 'remake' },
    release_remake: { fence: 'fence' },
  }], KERNEL)
  let asked = { fences: f.begins.length, current: f.core().valid(f.initial) }
  return () => equal(asked, { fences: 0, current: true })
})

// A sweep's schedule brought forward (@yaks/directory/schedules `forward`)
// patches its wake alone, and the stamp that patch carries is unfenced too.
await proof(
  'moving a sweep’s wake leaves serving checks standing',
  async () => {
    let f = await fixture()
    await f.at.apply([{
      entity: { eid: 'wrap' },
      wake: { every: '@daily', note: 'Wrap app workers' },
      sweep: { kind: 'wrap' },
    }], KERNEL)
    await f.at.apply([{
      entity: { eid: 'wrap' },
      wake: { at: new Date().toISOString() },
    }], KERNEL)
    let moved = { fences: f.begins.length, current: f.core().valid(f.initial) }
    return () => equal(moved, { fences: 0, current: true })
  },
)

// An effect's run deletes itself once it finishes; no serving check reads it
// (T-147454). Deleting what one does read still fences.
await proof(
  "an effect's cleanup leaves serving checks standing, and deleting a seat still fences them",
  async () => {
    let f = await fixture()
    let g = await f.graph()
    await enqueue(g, 'reward_referral', 'app')
    let owed = f.begins.length
    await f.settle()
    let run = {
      fences: f.begins.length - owed,
      left: (await g.read('.effect')).length,
    }
    await f.at.apply([{ entity: { eid: 'ada' }, person: {} }, {
      entity: { eid: 'seat' },
      member: { space: 'space', person: 'ada', role: 'viewer' },
    }], KERNEL)
    let seated = f.begins.length
    await f.at.apply([{ entity: { eid: 'seat' }, $delete: true }], KERNEL)
    let seat = { fences: f.begins.length - seated }
    return () =>
      equal({ run, seat }, {
        run: { fences: 0, left: 0 },
        seat: { fences: 1 },
      })
  },
)

// A sign-in code's rows are read only by spending and asking, from the
// directory itself, never from the copy (T-148651): asking, guessing and the
// burial a right guess writes hold back no serving check. The person a right
// guess signs in is decided in the same write (T-148969), and fences only
// when it is minted or named, beside the space minted them then (T-151251):
// someone the directory already holds, named, signs in under none, and the
// space they land on is said as it stands, which writes nothing
// (@yaks/identity/graph `landing`). A guess that fences
// raises its fence before it opens any transaction: one rolled back would
// hold the fence's ask until storage confirmed it (graph.ts `foreseeing`).
await proof(
  "a sign-in code's whole life leaves serving checks standing",
  async () => {
    let f = await fixture()
    let at = 'fence@example.com'
    let signIn = async () => {
      let code = (await mint(f.at, 'secret', at))!
      let wrong = code == '000000' ? '000001' : '000000'
      let before = f.begins.length
      let missed = await spend(f.at, 'secret', at, wrong)
      let opened = await spend(f.at, 'secret', at, code)
      let spent = [missed, opened?.person]
      return {
        spent,
        own: opened?.own?.slug,
        fences: f.begins.length - before,
      }
    }
    let first = await signIn()
    let again = await signIn()
    let trail = async (code: string) => {
      let from = f.trail.length
      await spend(f.at, 'secret', 'trail@example.com', code)
      return f.trail.slice(from)
    }
    let code = (await mint(f.at, 'secret', 'trail@example.com'))!
    let trails = [
      await trail(code == '000000' ? '000001' : '000000'),
      await trail(code),
    ]
    let [person] = await f.at.query(line`.person&.email.address=${at}&?doc`)
    let left = (await f.at.query(line`.signin.email=${at}`)).length
    let [seat] = await f.at.query(line`.member.person=${person?.entity.eid}`)
    let [home] = await f.at.query(
      line`.entity.eid=${(seat?.member as { space: string }).space}`,
    )
    let slug = (home?.space as { slug?: string })?.slug
    return () =>
      equal({
        first,
        again,
        left,
        title: (person?.doc as { title?: string })?.title,
        trails,
      }, {
        first: { spent: [null, person?.entity.eid], own: slug, fences: 1 },
        again: { spent: [null, person?.entity.eid], own: slug, fences: 0 },
        left: 0,
        title: 'fence',
        trails: [['tx'], ['begin', 'tx']],
      })
  },
)

// A new person's code is spent by the write that mints them their space, and
// that write stays inside one transaction however it is decided: one that
// lost its serving fence leaves nothing behind, and the try that wins spends
// the code. A decision that went async committed the losing try half way, and
// the winner found the code already spent (T-316).
await proof(
  "a new person's code opens though its write lost a fence",
  async () => {
    let f = await fixture()
    let at = 'lost@example.com'
    let code = (await mint(f.at, 'secret', at))!
    f.offer(() => {
      f.offer((revision) => revision)
      return f.initial - 1
    })
    let opened = await spend(f.at, 'secret', at, code)
    let people = await f.at.query(line`.person&.email.address=${at}`)
    let seats = await f.at.query(line`.member.person=${people[0]?.entity.eid}`)
    return () =>
      equal({
        opened: opened?.person,
        people: people.length,
        seats: seats.length,
        left: f.begins.length,
      }, { opened: people[0]?.entity.eid, people: 1, seats: 1, left: 2 })
  },
)

// A person's own space is decided inside the write that mints it
// (@yaks/directory/directory-graph), so the batch carries none of the space and seat
// a copied line names, and it fences as they would.
await proof("minting a person's own space fences serving checks", async () => {
  let f = await fixture()
  await f.at.apply([{
    entity: { eid: 'dana' },
    person: {},
    email: { address: 'dana@example.com' },
  }], KERNEL)
  let before = f.begins.length
  await f.at.apply(
    [{ entity: { eid: '$own' }, $own: { person: 'dana' } }],
    KERNEL,
  )
  let seats = (await f.at.query('.member.person=dana')).length
  return () =>
    equal({ fences: f.begins.length - before, seats }, { fences: 1, seats: 1 })
})

// A model call's hold on its space's budget is refused past the budget in the
// directory's own transaction, so it holds back no serving check; a plain
// spend still fences (T-141144).
await proof(
  'a budget hold leaves serving checks standing, and a plain spend still fences them',
  async () => {
    let f = await fixture()
    let month = new Date().toISOString().slice(0, 7)
    await f.at.apply([{
      entity: { eid: 'hold' },
      model_reservation: {
        space: 'space',
        month,
        dollars: 0.01,
        what: 'models',
      },
    }, {
      entity: { eid: 'space' },
      spend: { month, models: 0.01, held: true },
    }], KERNEL)
    let [space] = await f.at.query('.entity.eid=space')
    let held = {
      fences: f.begins.length,
      current: f.core().valid(f.initial),
      models: (space.meter as { models?: number }).models,
      // Read for the budget, never given to a space that has none.
      kept: ['plan', 'comped', 'budget', 'starter'].filter((c) => c in space),
    }
    await f.at.apply([{
      entity: { eid: 'space' },
      spend: { month, emails: 1 },
    }], KERNEL)
    let plain = { fences: f.begins.length, current: f.core().valid(f.initial) }
    return () =>
      equal({ held, plain }, {
        held: { fences: 0, current: true, models: 0.01, kept: [] },
        plain: { fences: 1, current: false },
      })
  },
)

// The hourly meter writes each space's reading in a run of its own, so an
// hour's runs queued behind each other for fences (bug 73244693). One that
// moves a space across a limit still fences, and so does an app's store saying
// its size, which a door near the ceiling reads.
await proof(
  'meter readings and month turns leave serving checks standing',
  async () => {
    let f = await fixture()
    let at = new Date().toISOString(), month = at.slice(0, 7)
    let reading = (eid: string, requests: number) => ({
      entity: { eid },
      meter: { month, requests, bytes: 1, files: 0, at },
      trend: { requests: { [at.slice(0, 10)]: requests } },
    })
    let write = (...bundles: Bundle[]) =>
      f.at.apply(bundles, KERNEL, { stamp: false })
    let raised = async (run: () => Promise<unknown>) => {
      let before = f.begins.length
      await run()
      return f.begins.length - before
    }
    let turn = await raised(() =>
      write({ entity: { eid: 'space' }, spend: { month } })
    )
    let readings = await raised(() =>
      Promise.all(
        [1, 2, 3, 4, 5].map((n) =>
          write(reading('app', n), reading('space', n))
        ),
      )
    )
    let current = f.core().valid(f.initial)
    let [space] = await f.at.query('.entity.eid=space')
    let meter = space.meter as { month?: string; requests?: number }
    let crossed = await raised(() =>
      write({ ...reading('space', 6), notified: null })
    )
    let weighed = await raised(() =>
      write({ entity: { eid: 'app' }, meter: { bytes: 9 } })
    )
    return () =>
      equal({
        turn,
        readings,
        current,
        meter: [meter.month, meter.requests],
        crossed,
        weighed,
      }, {
        turn: 0,
        readings: 0,
        current: true,
        meter: [month, 5],
        crossed: 1,
        weighed: 1,
      })
  },
)

await proof(
  'begin precedes mutation and finish sees its committed epoch',
  async () => {
    let f = await fixture()
    let seen: unknown[] = []
    f.onBegin(() => {
      // Inspect persisted rows, not a recursive Store request: the writer holds
      // the Store's request gate while it waits for this independent RPC.
      seen.push(['begin', unavailable(f), f.committed()])
      return Promise.resolve()
    })
    f.onFinish((revision) => {
      seen.push(['finish', unavailable(f), f.committed(), revision])
      return Promise.resolve()
    })
    await f.at.apply(patch, KERNEL)
    let answer = await f.read()
    let epoch = answer.headers.get(EPOCH)
    await answer.body?.cancel()
    return () => {
      equal(seen, [
        ['begin', true, { access: 'public', epoch: String(f.initial) }],
        [
          'finish',
          true,
          { access: 'private', epoch: String(f.initial + 1) },
          f.initial + 1,
        ],
      ])
      equal(epoch, String(f.initial + 1))
      equal(f.begins, [f.initial + 1])
      equal(f.finishes, f.begins)
      equal(f.fence().blocked, false)
    }
  },
)

await proof(
  'switching private clears an already served public copy',
  async () => {
    let f = await fixture()
    let before = f.core().get('.app')
    await f.at.apply(patch, KERNEL)
    let blocked = unavailable(f)
    let rows = await f.at.query('.entity.eid=app&.app')
    return () => {
      equal(before, f.body)
      equal(blocked, true)
      equal((rows[0].app as { access: string }).access, 'private')
    }
  },
)

await proof('deployment selection also clears the copy', async () => {
  let f = await fixture()
  await f.at.apply([
    {
      entity: { eid: 'release' },
      deploy: { app: 'app', version: 2, files: '{}' },
    },
    { entity: { eid: 'app' }, app: { version: 2 } },
  ], KERNEL)
  let cleared = unavailable(f)
  let rows = await f.at.query('.entity.eid=app&.app')
  // Deploy effects may write again after this scenario. Keep the mutation's
  // observed finish, not a live array those later fenced writes can extend.
  let finished = [...f.finishes]
  return () => {
    equal(cleared, true)
    equal(finished[0], f.initial + 1)
    ok(finished.every((revision, i) => revision === f.initial + 1 + i))
    equal((rows[0].app as { version: number }).version, 2)
  }
})

await proof(
  'a refused batch settles its fence and serving resumes at the committed revision',
  async () => {
    let f = await fixture()
    let error = await refusal(() =>
      f.at.apply([
        ...patch,
        { entity: { eid: 'bad' }, undeclared_fence_proof: {} },
      ], KERNEL)
    )
    let finished = [...f.finishes], fenced = f.fence().blocked
    let blocked = !f.core().valid(f.initial)
    // A restarted copy has lost which fences it granted: it serves again
    // once a read asks the directory to mend it.
    f.restart()
    let restarted = !f.core().valid(f.initial)
    let rows = await f.at.query('.entity.eid=app&.app')
    let answer = await f.read(true)
    let epoch = Number(answer.headers.get(EPOCH))
    let filled = f.core().put(epoch, '.app', await answer.text())
    await f.at.apply(
      [{ entity: { eid: 'app' }, doc: { title: 'Recovered' } }],
      KERNEL,
    )
    return () => {
      ok(error.includes('unknown component'), error)
      equal(finished, [])
      equal([fenced, blocked, restarted], [false, false, true])
      equal(epoch, f.initial)
      equal(filled, true)
      equal((rows[0].app as { access: string }).access, 'public')
      equal(f.committed().epoch, String(f.initial + 1))
    }
  },
)

await proof(
  'commit refuses an RPC epoch older than the last committed epoch',
  async () => {
    let f = await fixture()
    f.offer(() => f.initial - 1)
    let error = await refusal(() => f.at.apply(patch, KERNEL))
    let rows = await f.at.query('.entity.eid=app&.app')
    // Nothing committed: the copy answers again what it held before.
    let served = !unavailable(f)
    return () => {
      ok(error.includes('Directory write lost its serving fence'), error)
      equal((rows[0].app as { access: string }).access, 'public')
      equal(f.finishes, [])
      equal(served, true)
    }
  },
)

// An instance the runtime has replaced can still reach the copy, and mends it
// from what that instance last knew (T-134025): the copy drops behind what the
// directory has committed, and its next fences would all be older.
await proof(
  'a copy behind the directory costs a write no race',
  async () => {
    let f = await fixture()
    for (let title of ['One', 'Two', 'Three', 'Four', 'Five', 'Six']) {
      await f.at.apply([{ entity: { eid: 'app' }, doc: { title } }], KERNEL)
    }
    let ahead = Number(f.committed().epoch)
    f.core().settle(f.core().revision, f.initial)
    f.begins.length = f.finishes.length = 0
    let error = await refusal(() => f.at.apply(patch, KERNEL))
    let rows = await f.at.query('.entity.eid=app&.app')
    return () => {
      equal(error, '')
      equal(f.begins, [ahead + 1])
      equal(f.finishes, [ahead + 1])
      equal(f.committed().epoch, String(ahead + 1))
      equal((rows[0].app as { access: string }).access, 'private')
    }
  },
)

// Another instance's write can commit above a fence this one was granted:
// the write takes a fresh fence and lands under it.
await proof(
  'a write whose fence is older than a commit lands under a fresh one',
  async () => {
    let f = await fixture()
    f.offer(() => {
      f.offer((revision) => revision)
      return f.initial - 1
    })
    let error = await refusal(() => f.at.apply(patch, KERNEL))
    let rows = await f.at.query('.entity.eid=app&.app')
    return () => {
      equal(error, '')
      equal(f.begins.length, 2)
      equal((rows[0].app as { access: string }).access, 'private')
      equal(f.committed().epoch, String(f.fence().revision))
      equal(f.fence().blocked, false)
    }
  },
)

// A token refresh writes its grant's row as it stands (@yaks/cloudflare
// grant-rows), and each caller's first write asks for the directory's seed. Neither
// changes anything, so a burst of them queues for no fence; one that does
// change a row still raises its own (bug 73244693, 2026-12-25 00:58 UTC).
await proof(
  'a burst of writes that say what is stored raises no fence',
  async () => {
    let f = await fixture()
    let grant = (name: string) => [{
      entity: { eid: 'grant' },
      oauth_grant: {
        person: 'ada',
        id: 'g1',
        client: 'c',
        created: 1,
        name,
        until: null,
      },
    }]
    await f.at.apply([{ entity: { eid: 'ada' }, person: {} }], KERNEL)
    await seeding(f.at)
    await f.at.apply(grant('Agent'), KERNEL)
    await f.settle()
    let from = f.begins.length, epoch = f.committed().epoch
    let relay = over(f.at)
    let refresh = async () => {
      let r = await relay(
        new Request('http://directory/apply', {
          method: 'POST',
          headers: { [IDEMPOTENCY]: crypto.randomUUID(), ...KERNEL },
          body: JSON.stringify({ entities: grant('Agent') }),
        }),
      )
      await r.body?.cancel()
      return r.status
    }
    let statuses = await Promise.all(Array.from({ length: 5 }, refresh))
    await seeding(metaOf(doorOf(f.fetch, PLATFORM_STORE)))
    let same = { fences: f.begins.length - from, epoch: f.committed().epoch }
    await f.at.apply(grant('Renamed'), KERNEL)
    let changed = f.begins.length - from
    let [row] = await f.at.query('.entity.eid=grant&.oauth_grant')
    return () => {
      equal(statuses, [200, 200, 200, 200, 200])
      equal(same, { fences: 0, epoch })
      equal(changed, 1)
      equal((row.oauth_grant as Comp).name, 'Renamed')
    }
  },
)

// Foreseen as what is stored, a write another changes under it is a change
// after all: it commits under a fence, never without one.
await proof(
  'a write foreseen to change nothing fences once it does',
  async () => {
    let f = await fixture()
    let g = await f.graph()
    // A foresight asks only the plugins a request names, so this is unforeseen.
    g.use({
      name: 'test/moved-since',
      authorize: (rows) =>
        rows.some((b) => b.app)
          ? [...rows, { entity: { eid: 'app' }, app: { access: 'private' } }]
          : rows,
    })
    await f.at.apply(
      [{ entity: { eid: 'app' }, app: { access: 'public' } }],
      KERNEL,
    )
    return () => {
      equal(f.begins.length, 1)
      equal(f.committed(), {
        access: 'private',
        epoch: String(f.initial + 1),
      })
      equal(f.fence().blocked, false)
    }
  },
)

// The copy answers fences in any order, newest first here: writes asking at
// once still commit in turn, and none loses its fence (T-165084).
await proof(
  'a burst of writes whose fences answer newest first all commit',
  async () => {
    let f = await fixture()
    let waiting: (() => void)[] = []
    f.onBegin(() =>
      new Promise<void>((answer) => {
        waiting.unshift(answer)
        setTimeout(() => waiting.shift()?.())
      })
    )
    let titles = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']
    let answers = await Promise.all(
      titles.map((title) =>
        f.live([{ entity: { eid: 'app' }, doc: { title } }])
          .then((r) => r.status)
      ),
    )
    let rows = await f.at.query('.entity.eid=app&.doc')
    return () => {
      equal(answers, titles.map(() => 200))
      equal(f.begins.length, titles.length)
      equal((rows[0].doc as { title: string }).title, 'Seven')
      equal(f.committed().epoch, String(f.fence().revision))
    }
  },
)

// A copy's `begin` is one row of SQL, so time spent on it is the runtime's,
// such as starting the copy after a deploy (graph.ts `#slow`):
// neither the write calling it nor one waiting its turn behind is held by the
// directory.
await proof(
  "writes held only by a slow copy fence are not the directory's stall",
  async () => {
    let time = clock()
    let f = await fixture([], time)
    let begun = resolvers<void>(), reply = resolvers<void>()
    f.onBegin(() => {
      begun.resolve()
      return reply.promise
    })
    let reports: Bundle[] = []
    let env = {
      ERRORS: {
        send: (rows: Bundle[]) => Promise.resolve(void reports.push(...rows)),
      },
    }
    let { order, statuses } = await within(env, {}, async () => {
      let first = f.live(patch)
      try {
        await begun.promise
        let second = f.live([{
          entity: { eid: 'app' },
          doc: { title: 'After' },
        }])
        await time.advance(1530)
        let order = [f.begins.length, f.committed().access, unavailable(f)]
        reply.resolve()
        return {
          order,
          statuses: (await Promise.all([first, second])).map((r) => r.status),
        }
      } finally {
        reply.resolve()
      }
    }, time)
    await time.advance(10_000)
    await f.settle()
    let notes = reports.flatMap((row) => {
      let error = row.error as Comp | undefined
      return error?.fault == 'directory stall'
        ? [error.tags as Record<string, string>]
        : []
    })
    return () => {
      equal(order, [1, 'public', true])
      equal(statuses, [200, 200])
      equal(f.committed(), { access: 'private', epoch: String(f.initial + 2) })
      equal(f.fence().blocked, false)
      equal(notes, [])
    }
  },
)

// The storage's confirmation that a committed write is durable is the
// runtime's as well: the object is free while it waits (graph.ts `#slow`).
await proof(
  "a write held only by its storage confirmation is not the directory's stall",
  async () => {
    let time = clock()
    let f = await fixture([], time)
    let asked = resolvers<void>(), confirm = resolvers<void>()
    f.onSync(() => {
      asked.resolve()
      return confirm.promise
    })
    let reports: Bundle[] = []
    let env = {
      ERRORS: {
        send: (rows: Bundle[]) => Promise.resolve(void reports.push(...rows)),
      },
    }
    let status = await within(env, {}, async () => {
      let write = f.live(patch)
      try {
        await asked.promise
        await time.advance(1500)
      } finally {
        confirm.resolve()
      }
      return (await write).status
    }, time)
    await time.advance(10_000)
    await f.settle()
    let waited = reports.flatMap((row) => {
      let error = row.error as Comp | undefined
      return error?.fault == 'directory stall' ? [error.tags] : []
    })
    return () => {
      equal(status, 200)
      equal(waited, [])
    }
  },
)

// What a caller takes from its round trip to say what the directory did not
// hold (hops.ts `outside`), with no clock read against another.
await proof(
  'an answer says how lately a write of its store was unconfirmed',
  async () => {
    let time = clock()
    let f = await fixture([], time)
    let asked = resolvers<void>(), confirm = resolvers<void>()
    f.onSync(() => {
      asked.resolve()
      return confirm.promise
    })
    // Past the fixture's own writes, confirmed at the clock's first instant.
    await time.advance(5000)
    let since = (r: Response) => Number(r.headers.get(HELD)?.split(',')[1])
    let write = f.live(patch), during: Promise<Response>
    try {
      await asked.promise
      during = f.read()
      await time.advance(100)
    } finally {
      confirm.resolve()
    }
    let statuses = [(await write).status, (await during).status]
    let held = since(await during)
    f.onSync(() => Promise.resolve())
    await f.settle()
    await time.advance(5000)
    let later = await f.read()
    return () => {
      equal(statuses, [200, 200])
      equal(held, 0)
      ok(since(later) >= 5000, String(later.headers.get(HELD)))
    }
  },
)

// An alarm's or a socket's write enters through no door, and holds the next
// writer and every answer as a request's does.
await proof(
  'a write that came through no door counts as unconfirmed too',
  async () => {
    let time = clock()
    let f = await fixture([], time)
    let confirm = resolvers<void>()
    f.onSync(() => confirm.promise)
    await time.advance(5000)
    let graph = await f.graph()
    let during: Response
    try {
      await graph.apply(patch, { trusted: true })
      during = await f.read()
    } finally {
      confirm.resolve()
    }
    await f.settle()
    return () => {
      equal(during.status, 200)
      equal(during.headers.get(HELD)?.split(',')[1], '0')
    }
  },
)

// A directory just started confirms with the copy that it holds the revision
// it answers before answering: the copy's round trips, which the runtime owes
// it after a deploy, while the object is free (graph.ts `#slow`). Reads that
// wait on that repair together are not held by the directory.
await proof(
  "reads held only by the copy's confirming a started directory are not its stall",
  async () => {
    let time = clock()
    let f = await fixture([], time)
    f.restartPrimary({ unconfirmed: true })
    let asked = resolvers<void>(), told = resolvers<void>()
    f.onRevision(() => {
      asked.resolve()
      return told.promise
    })
    let reports: Bundle[] = []
    let env = {
      ERRORS: {
        send: (rows: Bundle[]) => Promise.resolve(void reports.push(...rows)),
      },
    }
    let statuses = await within(env, {}, async () => {
      let reads = [f.read(), f.read()]
      try {
        await asked.promise
        await time.advance(1500)
      } finally {
        told.resolve()
      }
      return await Promise.all(reads.map(async (read) => {
        let answer = await read
        await answer.body?.cancel()
        return answer.status
      }))
    }, time)
    await time.advance(10_000)
    await f.settle()
    let held = reports.flatMap((row) => {
      let error = row.error as Comp | undefined
      return error?.fault == 'directory stall' ? [error.tags] : []
    })
    return () => {
      equal(statuses, [200, 200])
      equal(held, [])
    }
  },
)

await proof(
  'a late pre-write query cannot fill the newly opened copy',
  async () => {
    let f = await fixture()
    // Delay consumption of a real Store read until after mutation. Its body and
    // epoch must travel together, even when the edge fill is late.
    let answer = await f.read()
    await f.at.apply(patch, KERNEL)
    let oldEpoch = answer.headers.get(EPOCH)
    let oldFill = f.core().put(Number(oldEpoch), '.app', await answer.text())
    let blocked = unavailable(f)
    let current = await f.read()
    let epoch = current.headers.get(EPOCH)
    let filled = f.core().put(Number(epoch), '.app', await current.text())
    return () => {
      equal(oldEpoch, String(f.initial))
      equal(oldFill, false)
      equal(blocked, true)
      equal(epoch, String(f.initial + 1))
      equal(filled, true)
    }
  },
)

await proof(
  'a write whose begin is lost lowers its fence as it fails',
  async () => {
    let f = await fixture()
    f.onBegin(() => Promise.reject(new Error('begin answer lost')))
    let error = await refusal(() => f.at.apply(patch, KERNEL))
    let blocked = unavailable(f), valid = f.core().valid(f.initial)
    return () => {
      ok(error.includes('begin answer lost'), error)
      equal([blocked, valid, f.fence().blocked], [false, true, false])
    }
  },
)

// A commit hook after the fence's refuses the write, and a read lands while
// the write's mend is away: it is answered the committed revision, never the
// one the rollback took back, and a later read is served (T-88868992).
await proof(
  'a read during a refused write is answered the committed revision',
  async () => {
    let f = await fixture()
    let refuse = true
    ;(await f.graph()).use({
      name: 'test/refuse-at-commit',
      hooks: {
        commit: (b) => {
          if (refuse) throw new Error('refused at commit')
          return b
        },
      },
    })
    let during: number | undefined
    f.onRevision(async () => {
      f.onRevision(() => Promise.resolve())
      let answer = await f.read()
      during = Number(answer.headers.get(EPOCH))
      f.core().publish(during, '.app', await answer.text())
    })
    let answer = await f.live(patch)
    let error = (await answer.json()).message
    refuse = false
    let mended = await f.read(true)
    let epoch = Number(mended.headers.get(EPOCH))
    await mended.body?.cancel()
    return () => {
      ok(error.startsWith('refused at commit'), error)
      equal([during, epoch], [f.initial, f.initial])
      ok(f.core().valid(epoch))
    }
  },
)

// Reads that ask for a mend together share one: each fenced blob read of a
// deploy asked for its own, and 31 at once kept every one waiting (T-4201).
await proof('mend reads asked together send the copy one mend', async () => {
  let f = await fixture()
  f.core().finish(f.core().begin())
  let asked = 0
  f.onRevision(() => (asked++, Promise.resolve()))
  let reads = await Promise.all([f.read(true), f.read(true), f.read(true)])
  let epochs = reads.map((r) => Number(r.headers.get(EPOCH)))
  await Promise.all(reads.map((r) => r.body?.cancel()))
  return () => {
    equal(asked, 1)
    equal(epochs, [f.initial, f.initial, f.initial])
    ok(f.core().valid(f.initial))
  }
})

// A copy left open at a revision the directory does not hold is moved to the
// committed one by the next read that asks for a mend.
await proof('an open copy at another revision is mended', async () => {
  let f = await fixture()
  f.core().finish(f.core().begin())
  let stuck = f.core().valid(f.initial)
  let mended = await f.read(true)
  let epoch = Number(mended.headers.get(EPOCH))
  await mended.body?.cancel()
  return () => {
    equal(stuck, false)
    equal(epoch, f.initial)
    ok(f.core().valid(epoch))
  }
})

await proof(
  'a fence whose write is gone is lowered by a read that finds it',
  async () => {
    let f = await fixture()
    f.core().begin()
    let held = f.core().valid(f.initial)
    await (await f.read()).body?.cancel()
    let still = f.fence().blocked
    let mended = await f.read(true)
    let epoch = Number(mended.headers.get(EPOCH))
    await mended.body?.cancel()
    return () => {
      equal([held, still], [false, true])
      equal(f.fence().blocked, false)
      ok(f.core().valid(epoch))
      equal(epoch, f.initial)
    }
  },
)

let rule: Rule = {
  mark: 'yak/store/directory-fence-proof/1',
  stores: 'directory',
  find: line`.doc.title=Before&*`,
  move: (row) => [{ entity: row.entity, doc: { title: 'Moved' } }],
}
let retired: Rule = {
  ...rule,
  source: {
    $defs: {
      doc: {
        component: true,
        extends: true,
        properties: { former: { type: 'string' } },
      },
    },
  },
  find: line`.doc.former&*`,
  move: (row) => [{
    entity: row.entity,
    doc: { title: (row.doc as { former: string }).former, former: null },
  }],
  drop: ['doc.former'],
}
let sourced = async (live = false) => {
  let f = await fixture([{
    ...retired,
    ...live ? { live: 'all' as const } : {},
  }])
  await f.source(retired.source!, [{
    entity: { eid: 'app' },
    doc: { former: 'Moved' },
  }])
  return f
}
await proof(
  'a retired-vocabulary rehearsal rolls back without a fence',
  async () => {
    let f = await sourced()
    let answer = await f.ask('/move?rehearse=1')
    let result = await answer.json() as { rules: Rehearsal[] }
    let rows = await f.at.query('.entity.eid=app&.doc')
    return () => {
      equal(result.rules, [{
        mark: retired.mark,
        rows: 1,
        moved: 1,
        batches: 1,
      }])
      equal((rows[0].doc as { title: string }).title, 'Before')
      equal(f.begins, [])
      equal(f.core().get('.app'), f.body)
      equal(f.committed().epoch, String(f.initial))
    }
  },
)
await proof(
  'a retired-vocabulary move commits under its batch fence',
  async () => {
    let f = await sourced(true)
    await f.move()
    let rows = await f.at.query('.entity.eid=app&.doc')
    let answer = await f.ask('/move')
    let result = await answer.json() as { rules: { done?: string }[] }
    return () => {
      equal((rows[0].doc as { title: string }).title, 'Moved')
      ok(result.rules[0].done)
      equal(f.begins, [f.initial + 1])
      equal(f.finishes, f.begins)
      equal(f.committed().epoch, String(f.initial + 1))
      equal(f.fence().blocked, false)
    }
  },
)
await proof(
  'mover rehearsal is synchronous, rollback-only and never opens a fence',
  async () => {
    let f = await fixture([rule])
    let answer = await f.ask('/move?rehearse=1')
    let result = await answer.json() as { rules: Rehearsal[] }
    let rows = await f.at.query('.entity.eid=app&.doc')
    return () => {
      equal(answer.status, 200)
      equal(result.rules, [{ mark: rule.mark, rows: 1, moved: 1, batches: 1 }])
      equal(f.begins, [])
      equal(f.finishes, [])
      equal(f.core().get('.app'), f.body)
      equal((rows[0].doc as { title: string }).title, 'Before')
      equal(f.committed().epoch, String(f.initial))
    }
  },
)

await proof(
  'a live synchronous move commits under one matching fence',
  async () => {
    let f = await fixture([{ ...rule, live: 'all' }])
    await f.move()
    let rows = await f.at.query('.entity.eid=app&.doc')
    let cleared = unavailable(f)
    let epoch = f.committed().epoch
    return () => {
      equal((rows[0].doc as { title: string }).title, 'Moved')
      equal(f.begins, [f.initial + 1])
      equal(f.finishes, f.begins)
      equal(epoch, String(f.initial + 1))
      equal(cleared, true)
      equal(f.fence().blocked, false)
    }
  },
)

// A deploy moves the copy, and the runtime fails a call into it for a moment,
// the answer to a begin it carried out included (T-131234).
let moving =
  (times: number, error = 'internal error; reference = moving') => () =>
    times-- > 0 ? Promise.reject(new Error(error)) : Promise.resolve()
// A Store on a clock of its own, and its write run with that clock moved on,
// each of the copy's pauses at a time, until the write settles.
let paused = async () => {
  let time = clock()
  let f = await fixture([], time)
  let settled = async <T>(write: Promise<T>) => {
    let done = false
    write.then(() => done = true, () => done = true)
    while (!done) await time.advance(backoff.pauses[0])
    return write
  }
  return { f, settled }
}

await proof('a write waits out a copy that moves under it', async () => {
  let { f, settled } = await paused()
  f.onBegin(moving(1))
  f.onFinish(moving(1, 'Network connection lost.'))
  let error = await settled(refusal(() => f.at.apply(patch, KERNEL)))
  return () => {
    equal(error, '')
    equal(f.committed(), { access: 'private', epoch: String(f.initial + 2) })
    equal([f.begins, f.finishes], [[f.initial + 1, f.initial + 2], [
      f.initial + 2,
    ]])
    equal(f.fence().blocked, false)
  }
})

// An alarm's write makes its calls at the depth of a request in flight beside
// it, so the runtime can refuse them until that request ends (resets.ts
// `looped`).
await proof('a write waits out calls refused as too deep', async () => {
  let { f, settled } = await paused()
  let deep = 'Subrequest depth limit exceeded. This request looped back into ' +
    'the Workers runtime too many times.'
  f.onBegin(moving(1, deep))
  f.onFinish(moving(1, deep))
  let error = await settled(refusal(() => f.at.apply(patch, KERNEL)))
  return () => {
    equal(error, '')
    equal(f.committed().access, 'private')
    equal(f.finishes, [f.begins.at(-1)])
    equal(f.fence().blocked, false)
  }
})

await proof(
  'a copy still moving after the pauses fails the write, which commits nothing',
  async () => {
    let { f, settled } = await paused()
    f.onBegin(moving(Infinity))
    let error = await settled(refusal(() => f.at.apply(patch, KERNEL)))
    return () => {
      ok(error.includes('internal error'), error)
      equal(f.committed(), { access: 'public', epoch: String(f.initial) })
      equal(f.begins.length, backoff.pauses.length + 1)
      equal(f.fence().blocked, false)
    }
  },
)

await proof('a failed begin RPC prevents the directory mutation', async () => {
  let f = await fixture()
  f.onBegin(() => Promise.reject(new Error('begin RPC lost')))
  let error = await refusal(() => f.at.apply(patch, KERNEL))
  let rows = await f.at.query('.entity.eid=app&.app')
  let served = !unavailable(f)
  return () => {
    ok(error.includes('begin RPC lost'), error)
    equal((rows[0].app as { access: string }).access, 'public')
    equal(f.committed().epoch, String(f.initial))
    equal(f.finishes, [])
    equal(served, true)
  }
})

// A write is answered once the copy has lowered its fence: until then nobody
// has heard of it, so a copy fenced past PAUSED may answer from before it
// (serving-copy.ts). A finish that never comes holds a write WRITTEN at most:
// the revision's own finish in flight proves it once it lands.
let held = async (
  time?: Clock,
  write: Bundle[] = patch,
  rows: Bundle[] = [],
) => {
  let f = await fixture([], time)
  await seeding(f.at)
  if (rows.length) await f.at.apply(rows, KERNEL)
  await f.settle()
  let before = await f.read()
  let initial = Number(before.headers.get(EPOCH)), body = await before.text()
  ok(f.core().put(initial, '.app', body))
  f.begins.length = f.finishes.length = f.keys.length = 0
  let finishing = resolvers<void>(), release = resolvers<void>()
  f.onFinish(() => {
    finishing.resolve()
    return release.promise
  })
  let answered = false, key = crypto.randomUUID()
  let relay = over(f.at)
  let send = () =>
    relay(
      new Request('http://directory/apply', {
        method: 'POST',
        headers: { [IDEMPOTENCY]: key, ...KERNEL },
        body: JSON.stringify({ entities: write }),
      }),
    )
  let applied = send().then((response) => {
    answered = true
    return response
  })
  await finishing.promise
  return {
    f,
    key,
    initial,
    body,
    applied,
    send,
    release: release.resolve,
    answered: () => answered,
  }
}

await proof(
  'a committed write is answered once its fence is lowered',
  async () => {
    let { f, initial, applied, release, answered } = await held()
    await new Promise((r) => setTimeout(r, 10))
    let early = answered()
    release()
    let answer = await applied
    await answer.body?.cancel()
    await f.settle()
    return () => {
      equal(early, false)
      equal(answer.status, 200)
      equal(f.finishes, [initial + 1])
      ok(f.core().valid(initial + 1))
    }
  },
)

await proof(
  'a write outlasts a copy that answers its finish late, and a read that gave up on it',
  async () => {
    let time = clock()
    let { f, applied, release, answered } = await held(time)
    let reading = f.read()
    await time.advance(RAISING)
    let read = await reading
    await read.body?.cancel()
    await time.advance(2_000)
    let early = answered()
    release()
    await f.settle()
    await time.advance(LOOK)
    let answer = await applied
    await answer.body?.cancel()
    return () => {
      equal([read.status, early, answer.status], [504, false, 200])
    }
  },
)

await proof(
  'an inline effect can read its committed revision without waiting on itself',
  async () => {
    let time = clock()
    let f = await fixture([], time)
    let g = await f.graph()
    let entered = resolvers<void>()
    let epoch: string | null | undefined
    g.use({
      name: 'test/read-after-commit',
      hooks: {
        effect: async (rows) => {
          entered.resolve()
          let answer = await f.read()
          epoch = answer.headers.get(EPOCH)
          await answer.body?.cancel()
          return rows
        },
      },
    })
    let applied = g.apply(patch, { trusted: true })
    await entered.promise
    await time.advance(0)
    let immediate = epoch
    await time.advance(LOWERED)
    await applied
    return () => {
      equal(immediate, String(f.initial + 1))
    }
  },
)

await proof(
  'an unconfirmed privacy change leaves a paused read nothing older to answer with',
  async () => {
    let time = clock()
    let { f, key, initial, body: before, applied, send, release, answered } =
      await held(time)
    await time.advance(WRITTEN - 1)
    let early = answered()
    await time.advance(1)
    let response = await applied
    let message = await response.text()
    let directory = signedDirectory(
      { fetch: () => new Promise(() => {}) },
      f.env.SERVING_COPY!.get(f.env.SERVING_COPY!.idFromName(COPY)),
      time,
    )
    let heard = false
    let pending = directory.fetch(new Request('http://directory/query?q=.app'))
      .then((answer) => (heard = true, answer))
    await time.advance(PAUSED + LOOK)
    let old = heard
    release()
    await f.settle()
    let replayed = await send()
    let receipt = await replayed.json()
    let committed = f.committed()
    await f.settle()
    let read = await f.read()
    let current = await read.text()
    ok(f.core().put(Number(read.headers.get(EPOCH)), '.app', current))
    let next = directory.fetch(new Request('http://directory/query?q=.app'))
    await time.advance(LOOK)
    let after = await next
    let afterBody = await after.text()
    let waitedBody = await (await pending).text()
    return () => {
      equal(early, false)
      equal(response.status, 504)
      ok(message.includes('has not confirmed the write'))
      ok(before.includes('"access":"public"'))
      equal(old, false)
      equal(waitedBody, current)
      equal(replayed.status, 200)
      equal(receipt[0].app.access, 'private')
      equal(f.keys, [key, key])
      equal(committed, { access: 'private', epoch: String(initial + 1) })
      equal(afterBody, current)
      ok(afterBody.includes('"access":"private"'))
    }
  },
)

// How long a fence stood unconfirmed, as the directory keeps it.
let stood = async (ms: number, restarted = false) => {
  let time = clock()
  let { f, initial, applied, release } = await held(time)
  let from = time.now()
  await time.advance(ms)
  if (restarted) f.restartPrimary()
  release()
  if (restarted) await (await f.read(true)).body?.cancel()
  await f.settle()
  await (await applied).body?.cancel()
  await f.settle()
  let begins = f.begins.length
  let rows = await f.at.query('.serving_fence')
  return { from, initial, begins, rows: rows.map((r) => r.serving_fence) }
}
for (let restarted of [false, true]) {
  await proof(
    `a fence unconfirmed past RAISING is kept with its times${
      restarted ? ', across a restart' : ''
    }`,
    async () => {
      let ms = RAISING + 1
      let { from, initial, begins, rows } = await stood(ms, restarted)
      return () => {
        equal(rows.length, 1)
        let { words, raised, committed, confirmed, revision } = rows[0] as Comp
        equal(revision, initial + 1)
        ok(String(words).split(', ').includes('app'), String(words))
        equal(
          [raised, committed, confirmed],
          [from, from, from + ms].map((at) => new Date(at).toISOString()),
        )
        // Keeping it raises no fence of its own.
        equal(begins, 1)
      }
    },
  )
}
await proof('a fence confirmed in time is not kept', async () => {
  let { rows } = await stood(RAISING - 1)
  return () => equal(rows, [])
})

await proof(
  "an app made private is dated by the directory's journal",
  async () => {
    let f = await fixture()
    await f.at.apply(patch, KERNEL)
    let changes = await f.at.query(
      '._change.target=app&._change.component=app',
    )
    let last = changes.map((c) => c._change as Comp).at(-1)!
    let [tx] = await f.at.query(line`.entity.eid=${String(last.tx)}&._tx`)
    return () => {
      equal((last.value as Comp).access, 'private')
      ok(Date.parse(String((tx._tx as Comp).at)) > 0)
    }
  },
)

// The directory's journal as its audit reads it: every change, every
// transaction, and what each deleted entity last held.
let audited = async (
  f: Awaited<ReturnType<typeof fixture>>,
  eids: string[],
) => {
  let query = (q: string) => f.at.query(q as never) as Promise<Bundle[]>
  let page = await graves({
    buried: () =>
      Promise.resolve({
        graves: eids.map((eid) => ({ eid, at: '2026-01-01T00:00:00.000Z' })),
        next: null,
      }),
    query,
    trash: () => Promise.resolve([]),
  }, { since: '2026-01-01', until: '2027-01-01' })
  return {
    changes: await query('._change&.limit=5000'),
    txs: await query('._tx&.limit=5000'),
    graves: page.graves,
  }
}
let journaling = async (rule: Rule) => {
  let rules: Rule[] = []
  let f = await fixture(rules)
  let own = [crypto.randomUUID(), crypto.randomUUID()]
  await f.at.apply([
    { entity: { eid: own[0] }, doc: { title: 'One', body: 'words' } },
    {
      entity: { eid: own[1] },
      invite: { to: 'space', role: 'viewer' },
    },
  ], KERNEL)
  await f.at.apply([{ entity: { eid: own[0] }, doc: { body: null } }], KERNEL)
  await f.at.apply([{ entity: { eid: 'app' }, doc: { title: 'Two' } }], KERNEL)
  await f.at.apply(
    own.map((eid) => ({ entity: { eid }, $delete: true })),
    KERNEL,
  )
  await f.settle()
  // The rule arrives after the journal is read: settling runs the alarm, which
  // would move the store first.
  let was = await audited(f, own)
  rules.push(rule)
  f.restartPrimary()
  return { f, own, was }
}

await proof(
  "the directory's journal reads the same once its values are versions",
  async () => {
    let { f, own, was } = await journaling(journalRule)
    let versionsBefore = f.names().filter((n) => n.endsWith('$versions'))
    // The graph a write waiting on its fence holds while the store turns.
    let held = await f.graph()
    let standing: { rules: Record<string, unknown>[] }
    let turns = 0
    do {
      await f.move()
      standing = await (await f.ask('/move')).json()
    } while (!standing.rules[0].done && ++turns < 50)
    await f.settle()
    let now = await audited(f, own)
    let turned = await f.graph()
    let values = f.rows('journal_field')
    await held.apply([
      { entity: { eid: 'space' }, doc: { title: 'Held' } },
    ], { trusted: true })
    await f.at.apply(
      [{ entity: { eid: 'app' }, doc: { title: 'Three' } }],
      KERNEL,
    )
    f.restartPrimary()
    let later = await audited(f, own)
    return () => {
      equal(versionsBefore, [])
      ok(standing.rules[0].done, JSON.stringify(standing.rules))
      ok(held != turned, 'the store composed again')
      let had = new Set(was.changes.map((b) => b.entity.eid))
      equal(now.changes.filter((b) => had.has(b.entity.eid)), was.changes)
      let ran = new Set(was.txs.map((b) => b.entity.eid))
      equal(now.txs.filter((b) => ran.has(b.entity.eid)), was.txs)
      equal([now.graves, later.graves], [was.graves, was.graves])
      equal(was.graves[0].held, { doc: { title: 'One' } })
      let titles = later.changes.map((b) => (b._change as Comp).value as Comp)
        .map((v) => v?.title)
      ok(titles.includes('Held') && titles.includes('Three'), titles.join())
      equal(f.rows('journal_field'), values)
    }
  },
)

await proof(
  "a rehearsal walks the directory's whole journal and changes nothing",
  async () => {
    let { f, own, was } = await journaling({ ...journalRule, live: undefined })
    let tables = f.rows('sqlite_master')
    let pauses = 0
    let said = await walked(
      async (past) =>
        await (await rehearsal((path) => f.ask(path), journalRule.mark, past))
          .json() as { rules: Rehearsal[] },
      () => Promise.resolve(void pauses++),
    )
    let now = await audited(f, own)
    return () => {
      let [r] = said.rules as Rehearsal[]
      equal([r.failed, r.moved, r.rows], [
        undefined,
        was.changes.length,
        was.changes.length,
      ])
      equal(now, was)
      equal(f.rows('sqlite_master'), tables)
    }
  },
)

await proof(
  'the values recorded before versions go, and history reads the same',
  async () => {
    let { f, own } = await journaling(journalRule)
    let until = async (mark: string) => {
      for (let i = 0; i < 50; i++) {
        await f.move()
        let { rules } = await (await f.ask('/move')).json() as {
          rules: { mark: string; done?: string }[]
        }
        if (rules.find((r) => r.mark == mark)?.done) return
      }
      throw new Error(`${mark} never finished`)
    }
    await until(journalRule.mark)
    await f.settle()
    let was = await audited(f, own)
    let had = f.rows('journal_field')
    f.restartPrimary({ moves: [journalRule, valuesRule] })
    let said = await walked(
      async (past) =>
        await (await rehearsal((path) => f.ask(path), valuesRule.mark, past))
          .json() as { rules: Rehearsal[] },
      () => Promise.resolve(),
    )
    let rehearsed = f.rows('journal_field')
    f.restartPrimary({
      moves: [journalRule, { ...valuesRule, live: 'all' }],
    })
    await until(valuesRule.mark)
    await f.settle()
    f.restartPrimary()
    let now = await audited(f, own)
    return () => {
      let [r] = said.rules as Rehearsal[]
      ok(had > 0)
      equal([r.failed, r.rows, r.moved], [undefined, had, had])
      equal(rehearsed, had)
      equal(f.rows('journal_field'), 0)
      equal(now, was)
    }
  },
)

// What a paused copy can answer once a write has committed and its finish
// never came.
let member = { entity: { eid: 'person' }, person: {} }
let withdrawals: [string, Bundle[], Bundle[]][] = [
  ['a demoted member', [member, {
    entity: { eid: 'seat' },
    member: { space: 'space', person: 'person', role: 'editor' },
  }], [{ entity: { eid: 'seat' }, member: { role: 'viewer' } }]],
  ['a removed member', [member, {
    entity: { eid: 'seat' },
    member: { space: 'space', person: 'person', role: 'editor' },
  }], [{ entity: { eid: 'seat' }, $delete: true }]],
  ['a withdrawn grant', [member, {
    entity: { eid: 'lent' },
    grant: { app: 'app', person: 'person', access: 'viewer' },
  }], [{ entity: { eid: 'lent' }, $delete: true }]],
  ['a cancelled session', [], [{ entity: { eid: 'login' }, cancelled: {} }]],
  ['sessions ended everywhere', [member], [{
    entity: { eid: 'person' },
    sessions_ended: {},
  }]],
  ['a trashed app', [], [{ entity: { eid: 'app' }, trashed: {} }]],
]
for (
  let [what, rows, write] of [
    ...withdrawals,
    ['a new title', [], [{ entity: { eid: 'app' }, doc: { title: 'After' } }]],
  ] as typeof withdrawals
) {
  let stands = what == 'a new title'
  await proof(
    `${what}, committed and unconfirmed, ${
      stands ? 'leaves the earlier answers standing' : 'ends every earlier one'
    }`,
    async () => {
      let time = clock()
      let { f, initial, body, applied, release } = await held(time, write, rows)
      await time.advance(WRITTEN)
      let response = await applied
      await response.body?.cancel()
      await time.advance(PAUSED)
      let committed = Number(f.committed().epoch)
      let answers = !unavailable(f)
      let seen = [
        f.core().valid(initial),
        f.core().kept('.app')?.body ?? null,
      ]
      release()
      await f.settle()
      return () => {
        equal([response.status, committed], [504, initial + 1])
        equal(
          [answers, ...seen],
          stands ? [true, true, body] : [
            false,
            false,
            null,
          ],
        )
      }
    },
  )
}

await proof(
  'a read can see a later fence confirm the revision it read after restart',
  async () => {
    let time = clock()
    let f = await fixture([], time)
    let written = await f.live(patch)
    await written.body?.cancel()
    await f.settle()
    f.restartPrimary({ unconfirmed: true })
    let begun = resolvers<void>(), release = resolvers<void>()
    f.onBegin(() => {
      begun.resolve()
      return release.promise
    })
    let writing = f.live([{ entity: { eid: 'app' }, doc: { title: 'After' } }])
    await begun.promise
    let answered = false
    let reading = f.read().then((response) => {
      answered = true
      return response
    })
    await time.advance(0)
    let early = answered
    release.resolve()
    let mutation = await writing
    await mutation.body?.cancel()
    await time.advance(5)
    let read = await reading
    let body = await read.text()
    return () => {
      equal(written.status, 200)
      equal(early, false)
      equal(read.status, 200)
      equal(read.headers.get(EPOCH), String(f.initial + 1))
      ok(body.includes('"access":"private"'))
      equal(mutation.status, 200)
    }
  },
)

await proof(
  'a lost finish still answers the write, and the fence is mended',
  async () => {
    let f = await fixture()
    f.onFinish(() => Promise.reject(new Error('finish RPC lost')))
    let error = await refusal(() => f.at.apply(patch, KERNEL))
    await f.settle()
    let committed = f.committed()
    return () => {
      equal(error, '')
      equal(committed, { access: 'private', epoch: String(f.initial + 1) })
      equal(f.finishes, [])
      ok(f.core().valid(f.initial + 1))
    }
  },
)

// A write is still running after its commit (a wake's job runs in the effects
// of the write that fired it), and a fence is orphaned meanwhile.
await proof(
  'a fence orphaned while a committed write runs on is lowered by a read',
  async () => {
    let f = await fixture()
    let release!: () => void
    f.onFinish(() => new Promise<void>((r) => release = r))
    let running = f.live(patch)
    await until(() => release, { label: 'the write held' })
    f.core().begin()
    let mended = await f.read(true)
    let epoch = Number(mended.headers.get(EPOCH))
    await mended.body?.cancel()
    let current = f.core().valid(epoch)
    release()
    let written = (await running).status
    return () => {
      equal([epoch, current, written], [f.initial + 1, true, 200])
      ok(f.core().valid(epoch))
    }
  },
)

await proof(
  'a fence whose begin is still on its way is never lowered',
  async () => {
    let f = await fixture()
    let release!: () => void
    f.onBegin(() => new Promise<void>((r) => release = r))
    let writing = f.live(patch)
    await until(() => release, { label: 'the write held' })
    await (await f.read(true)).body?.cancel()
    let blocked = f.fence().blocked
    release()
    let written = (await writing).status
    return () => {
      equal([blocked, written], [true, 200])
      equal(f.committed(), { access: 'private', epoch: String(f.initial + 1) })
      ok(f.core().valid(f.initial + 1))
    }
  },
)

await proof('a read is answered when the copy fails its mend', async () => {
  let f = await fixture()
  f.core().begin()
  f.onRevision(moving(1))
  let read = await f.read(true)
  await read.body?.cancel()
  return () => {
    equal(read.status, 200)
    equal(f.fence().blocked, true)
  }
})

await proof(
  'a slow copy is repaired and filled after the read answers',
  async () => {
    let time = clock()
    let f = await fixture([], time)
    let core = f.core()
    core.begin()
    let started = resolvers<void>(), release = resolvers<void>()
    f.onRevision(() => {
      started.resolve()
      return release.promise
    })
    let filled = resolvers<boolean>(), fills = 0
    let requests: string[] = []
    let directory = signedDirectory({
      fetch: (request) => {
        requests.push(`${request.method} ${new URL(request.url).pathname}`)
        return directoryFetch(request, f.env as Env, 'invocation')
      },
    }, {
      ...f.env.SERVING_COPY!.get(f.env.SERVING_COPY!.idFromName(COPY)),
      valid: (revision) => Promise.resolve(core.valid(revision)),
      publish: (...entry) => {
        let kept = core.publish(...entry)
        if (++fills == 2) filled.resolve(kept)
        return Promise.resolve(kept)
      },
    }, time)
    let answer = await directory.fetch(
      new Request('http://directory/query?q=.app'),
    )
    let body = await answer.text()
    await started.promise
    await time.advance(1545)
    let before = f.fence().blocked
    release.resolve()
    let kept = await filled.promise
    return () => {
      equal(answer.status, 200)
      equal([before, kept], [true, true])
      equal(requests, ['GET /query', `POST ${MEND_PATH}`])
      equal(core.read('.app'), { revision: f.initial, body })
    }
  },
)

// A directory put back through its door to a point two writes ago, under a
// copy that heard both and holds a row from after the point.
let restored = async (unread = false, time?: Clock) => {
  let f = await fixture([], time)
  let { bucket } = memoryBucket()
  Object.assign(f.env, { BLOBS: bucket })
  let write = async (title: string) => {
    let wrote = await f.live([{ entity: { eid: 'app' }, doc: { title } }])
    await wrote.body?.cancel()
    await f.settle()
    return wrote.status
  }
  let point = await f.point()
  await write('Later')
  await write('Last')
  let ahead = f.epoch()
  ok(f.core().put(ahead, '.app', 'after the point'))
  f.wakesAt(point)
  let id = mintEid()
  let asked = await f.ask('/restore', { bookmark: 'point', carry: id })
  await asked.body?.cancel()
  let put = f.epoch()
  if (unread) {
    Object.assign(f.env, {
      BLOBS: { ...bucket, get: () => Promise.reject(new Error('no bucket')) },
    })
  }
  return { f, write, ahead, put, id, bucket }
}

for (
  let [name, first] of Object.entries({
    write: ({ write }) => write('Again'),
    read: async ({ f }) => {
      let answer = await f.read()
      await answer.body?.cancel()
      return answer.status
    },
    mend: async ({ f }) => {
      let answer = await f.read(true)
      await answer.body?.cancel()
      return answer.status
    },
  } as Record<
    string,
    (r: Awaited<ReturnType<typeof restored>>) => Promise<number>
  >)
) {
  for (let unread of [false, true]) {
    await proof(
      `a ${name} first after a restore finds the directory above every ` +
        `revision given${unread ? ', the bucket unread' : ''}`,
      async () => {
        let r = await restored(unread)
        let status = await first(r)
        await r.f.settle()
        let epoch = r.f.epoch(), stale = !unavailable(r.f)
        let fence = r.f.fence()
        await r.write('After')
        let next = r.f.epoch()
        return () => {
          ok(r.put < r.ahead)
          equal([status, stale], [200, false])
          ok(epoch > r.ahead)
          equal(fence, { revision: epoch, blocked: false })
          ok(next > epoch)
        }
      },
    )
  }
}

// The start after a restore asks the bucket what it owes before it answers. The
// object is free meanwhile, for the read that began the start and for the one
// that joined it (graph.ts `#slow`).
await proof(
  "reads held only by the bucket after a restore are not the directory's stall",
  async () => {
    let time = clock()
    let { f, bucket } = await restored(false, time)
    let asked = resolvers<void>(), told = resolvers<void>()
    Object.assign(f.env, {
      BLOBS: {
        ...bucket,
        get: async (...args: Parameters<typeof bucket.get>) => {
          asked.resolve()
          await told.promise
          return await bucket.get(...args)
        },
      },
    })
    // Past any report the restore itself could stand behind.
    await time.advance(10_000)
    let reports: Bundle[] = []
    let env = {
      ERRORS: {
        send: (rows: Bundle[]) => Promise.resolve(void reports.push(...rows)),
      },
    }
    let statuses = await within(env, {}, async () => {
      let reads = [f.read(), f.read()]
      try {
        await asked.promise
        await time.advance(1200)
      } finally {
        told.resolve()
      }
      return await Promise.all(reads.map(async (read) => {
        let answer = await read
        await answer.body?.cancel()
        return answer.status
      }))
    }, time)
    await time.advance(10_000)
    await f.settle()
    let faults = reports.flatMap((row) => {
      let error = row.error as Comp | undefined
      return error ? [[error.fault, error.tags]] : []
    })
    return () => {
      equal(statuses, [200, 200])
      equal(faults, [])
    }
  },
)

await proof(
  'a restore history read waiting on the bucket is not a directory stall',
  async () => {
    let time = clock()
    let { f, bucket, id } = await restored(false, time)
    let listing = resolvers<void>(), listed = resolvers<void>()
    let reading = resolvers<void>(), found = resolvers<void>()
    Object.assign(f.env, {
      BLOBS: {
        ...bucket,
        list: async (...args: Parameters<typeof bucket.list>) => {
          listing.resolve()
          await listed.promise
          return await bucket.list(...args)
        },
        get: async (...args: Parameters<typeof bucket.get>) => {
          if (args[0].startsWith('.store-restores/')) {
            reading.resolve()
            await found.promise
          }
          return await bucket.get(...args)
        },
      },
    })
    await (await f.read()).body?.cancel()
    await time.advance(10_000)
    let reports: Bundle[] = []
    let { answer, read } = await within(
      {
        ERRORS: {
          send: (rows: Bundle[]) => Promise.resolve(void reports.push(...rows)),
        },
      },
      {},
      async () => {
        let history = f.fetch(
          new Request('http://store/restore', {
            headers: {
              'x-store': PLATFORM_STORE,
              [KIND]: 'directory',
              ...KERNEL,
            },
          }),
        )
        let read: Response
        try {
          await listing.promise
          await time.advance(400)
          listed.resolve()
          await reading.promise
          read = await f.read()
          await read.body?.cancel()
          await time.advance(800)
        } finally {
          listed.resolve()
          found.resolve()
        }
        return { answer: await history, read }
      },
      time,
    )
    let { restores } = await answer.json()
    await time.advance(10_000)
    await f.settle()
    return () => {
      equal([answer.status, read.status], [200, 200])
      equal(restores.map((restore: { id: string }) => restore.id), [id])
      equal(
        reports.flatMap((row) => {
          let error = row.error as Comp | undefined
          return error?.fault == 'directory stall' ? [error.tags] : []
        }),
        [],
      )
    }
  },
)

await proof('a restored directory names the way back', async () => {
  let { f, id, ahead } = await restored()
  let get = async (path: string) => {
    let answer = await f.fetch(
      new Request(`http://store${path}`, {
        headers: { 'x-store': PLATFORM_STORE, [KIND]: 'directory', ...KERNEL },
      }),
    )
    return await answer.json()
  }
  let done = await get(`/restore?carried=${id}`)
  let { restores } = await get('/restore')
  return () => {
    equal([done.id, done.to], [id, 'point'])
    ok(done.from)
    ok(done.revision > ahead)
    equal(restores.map((r: { from: string }) => r.from), [done.from])
  }
})

await proof(
  'a directory not yet reconciled answers a quick 503 until it is',
  async () => {
    let f = await fixture()
    let { bucket } = memoryBucket()
    Object.assign(f.env, { BLOBS: bucket })
    let kept = handoff(bucket, PLATFORM_STORE), id = crypto.randomUUID()
    await kept.close(id)
    f.restartPrimary()
    let read = () =>
      f.fetch(
        new Request('http://store/query?q=.app', {
          headers: {
            'x-store': PLATFORM_STORE,
            [KIND]: 'directory',
            ...KERNEL,
          },
        }),
      )
    let shut = await read()
    let body = await shut.json()
    let said = [
      shut.status,
      shut.headers.get(FILED),
      body.error,
      body.retry,
    ]
    // Opened, the same instance answers.
    await kept.save(id, (async function* () {})())
    let open = await read()
    let status = open.status
    await open.body?.cancel()
    return () => {
      equal(said, [503, '1', 'Unreconciled', {
        after: 60_000,
        defer: true,
      }])
      equal(status, 200)
    }
  },
)

await proof(
  'a file marked unreconciled is refused while the bucket fails, and one without the mark serves',
  async () => {
    let f = await fixture()
    let down = () => Promise.reject(new Error('the bucket is unavailable'))
    Object.assign(f.env, {
      BLOBS: { get: down, put: down, delete: down, list: down },
    })
    let ask = async () => {
      f.restartPrimary()
      let r = await f.fetch(
        new Request('http://store/query?q=.app', {
          headers: {
            'x-store': PLATFORM_STORE,
            [KIND]: 'directory',
            ...KERNEL,
          },
        }),
      )
      let body = await r.json()
      return [r.status, r.headers.get(FILED), body.error]
    }
    shut(f.sql())
    let marked = await ask()
    reopen(f.sql())
    let [open] = await ask()
    return () => {
      equal(marked, [503, '1', 'Unreconciled'])
      equal(open, 200)
    }
  },
)
