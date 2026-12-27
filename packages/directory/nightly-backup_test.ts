// A whole night of the platform's backup, from its stores, vault, workbenches
// and files to an S3 bucket in memory, and back.
import { type Recovery, restore, type Root } from '@yaks/backup'
import type { Receipt as Sent } from '@yaks/backup/exclusions'
import { type Receipt, step, STEP_MS } from '@yaks/backup/nightly'
import { s3 } from '@yaks/backup/s3'
import { bucketObjects } from '@yaks/blob'
import { addressed } from '@yaks/blob/pin'
import {
  bodies,
  type GitLoan,
  type Held,
  importReleases,
  refAt,
  refreshSpacePack,
} from '@yaks/git/app-source'
import { objects } from '@yaks/git'
import type { Graph } from '@yaks/graph'
import { memoryBucket } from '@yaks/blob/memory'
import { type BackupAsk, objectBackup } from '@yaks/durable-object/backup'
import { system } from '@yaks/fp'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { equal, ok, test, throws } from '@yaks/testing'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import { durable } from '../durable-object/testing.ts'
import { fixture } from './backup_fixture_test.ts'
import { type BackupHost, nightlyBackup, publisher } from './nightly-backup.ts'

import { type D1Vault, d1Vault, vaultKey } from '@yaks/d1'
import { driver } from '@yaks/durable-object/sql'
import { toBase64 } from '@yaks/fp'
import { sha256 } from '@yaks/graph/sha256'
import { ddl } from '@yaks/journal'
import { logFor } from '@yaks/journal/graph'
import { line } from '@yaks/query'
import type { Box } from '@yaks/sandbox/cloudflare'
import type { Head } from '../sandbox/recovery.ts'
import { packed } from '@yaks/secrets/export'
import type { Driver } from '@yaks/sql'
import { storage as storageSql } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { d1 } from '../d1/testing.ts'
import { GIT_STORE } from './backup-source.ts'
import { directoryDerived } from './directory-derived.ts'
import { compose, type Deferred } from '@yaks/workerd/compose'
import type { StoreAddress } from '@yaks/platform/restore'
import { beforeBackup, restoreHold } from './object-backup.ts'
import { RESTORE_METHOD } from './object-hosts.ts'
import { readDirectory } from './restore-git.ts'
import type { LocalWorkspace } from './restore-local.ts'
import {
  recoverPlatform,
  type StagedStore,
  type Workspace,
} from './restore-platform.ts'
import type { RemotePlatform } from './restore-remote.ts'
import { type Found, restoreNight } from './restore-run.ts'
import { installStores, stagedGraphs, stagedStore } from './restore-stores.ts'
import { gitVocab, vocab } from './restore_fixture_test.ts'

let identity = await generateIdentity()
let recipient = await identityToRecipient(identity)
let to = {
  endpoint: 'https://s3.test',
  region: 'r',
  bucket: 'b',
  prefix: 'yaks/',
  lockDays: 25,
}

// Versioned storage behind S3's PUT and GET.
let storage = () => {
  let held = new Map<string, Uint8Array<ArrayBuffer>>()
  let ask = async (input: RequestInfo | URL, init?: RequestInit) => {
    let request = new Request(input, init)
    let url = new URL(request.url)
    if (request.method == 'PUT') {
      let version = crypto.randomUUID()
      held.set(
        `${url.pathname} ${version}`,
        new Uint8Array(await request.arrayBuffer()),
      )
      return new Response(null, { headers: { 'x-amz-version-id': version } })
    }
    let version = url.searchParams.get('versionId')!
    let body = held.get(`${url.pathname} ${version}`)
    return new Response(body, {
      status: body ? 200 : 404,
      headers: { 'x-amz-version-id': version },
    })
  }
  return { fetch: ask as typeof fetch, held }
}

let world = async (
  refused?: string,
  source?: Partial<Pick<BackupHost, 'files' | 'stores' | 'vault'>>,
) => {
  let now = Date.parse('2026-03-01T00:00:00Z')
  let directory = fixture(true), empty = durable()
  let ns = {
    idFromName: (name: string) => name,
    get: (id: unknown) => ({
      fetch: () => {
        throw new Error('must use private RPC')
      },
      backupStorage: (ask: BackupAsk) => {
        // Each store takes a step's time, so the night takes many.
        now += STEP_MS
        return id == refused
          ? Promise.resolve(
            Response.json({ refused: 'too little room' }, { status: 409 }),
          )
          : objectBackup(id == PLATFORM_STORE ? directory : empty, ask)
      },
    }),
  }
  let blobs = memoryBucket(), models = memoryBucket(), state = memoryBucket()
  await blobs.bucket.put('sha/photo', 'a photo')
  let roots: Root[] = [], told: Receipt[] = [], sent: Sent[] = []
  let remote = storage()
  let host = {
    to,
    key: () => ({ accessKeyId: 'k', secretAccessKey: 's' }),
    fetch: remote.fetch,
    recipients: () => Promise.resolve([recipient]),
    witness: {
      exclusions: {
        through: () => Promise.resolve(sent.length),
        get: (_: string, seq: number) => Promise.resolve(sent[seq - 1]),
        record: (_: string, one: Sent) => Promise.resolve(void sent.push(one)),
      },
      anchor: () => ({
        record: (root: Root) => Promise.resolve(void roots.push(root)),
      }),
    },
    clock: { ...system, now: () => now },
    stores: { STORE: ns, BUILDER: ns },
    files: {
      BLOBS: blobs.bucket,
      MODEL_RECEIPTS: models.bucket,
      WORKBENCH: { idFromName: (name: string) => name, get: () => ({}) },
      directory: {
        all: () => Promise.resolve([]),
        allApps: () => Promise.resolve([]),
        pins: () => Promise.resolve({ sources: [], shas: new Set<string>() }),
        marks: () => Promise.resolve([]),
      },
      lent: { read: () => Promise.resolve([]) },
    },
    vault: {
      vault: {
        salt: () => Promise.resolve(new Uint8Array()),
        rows: () => Promise.resolve([['k', 'sealed']]),
      },
      yakExport: () => Promise.resolve({ text: 'age', keys: ['VAULT_KEY'] }),
    },
    erasures: {
      cut: (ledger: string) =>
        Promise.resolve({ ledger, through: sent.length, at: now }),
    },
    state: bucketObjects(state.bucket),
    tell: (receipt: Receipt) => Promise.resolve(void told.push(receipt)),
    ...source,
  } as unknown as BackupHost
  let night = async () => {
    // A host of its own for each step, as each is a call of its own.
    for (let steps = 1;; steps++) {
      if (!(await step(nightlyBackup(host))).more) return steps
    }
  }
  let recovery = (order = roots.slice().reverse()): Recovery => ({
    candidates: order.map((root) => ({
      root,
      anchor: { read: () => Promise.resolve(root) },
    })),
    source: 'yaks.app',
    compatibility: 'yaks.app-1',
    destination: s3({ ...to, prefix: 'yaks/nights/' }, host),
    evidence: {
      destination: s3({ ...to, prefix: 'yaks/erasures/' }, host),
      witness: host.witness.exclusions,
    },
    now: host.clock!.now,
  })
  let back = async () => {
    let options = recovery()
    let { root, anchor } = options.candidates[0]
    let restored = await restore(
      root,
      options,
      options.destination,
      anchor,
      identity,
      options.evidence,
      options.now,
    )
    let names: string[] = []
    for await (let entry of restored.entries) {
      names.push(entry.name)
      await new Response(entry.body).arrayBuffer()
    }
    return names
  }
  return {
    host,
    night,
    back,
    told,
    roots,
    recovery,
    remote,
    advance: (ms: number) => now += ms,
  }
}

test('a night copies the stores, then the vault, then the files', async () => {
  let { night, back, told } = await world()
  ok(await night() > 1)
  equal(told.map(({ night, status }) => [night, status]), [
    ['2026-03-01', 'complete'],
  ])
  let kinds = (await back()).map((name) => name.split('/')[0])
  equal(kinds.filter((kind, i) => kind != kinds[i - 1]), [
    'store',
    'vault',
    'workbenches',
    'files',
  ])
})

test('a store that cannot be copied is named, and the rest are kept', async () => {
  let { night, back, told } = await world('moved-store')
  await night()
  equal(told.map(({ status, missing }) => [status, missing]), [
    ['incomplete', 1],
  ])
  let names = await back()
  ok(names.includes('backup/missing'))
  ok(names.some((name) => name.startsWith('store/operator/')))
  ok(!names.some((name) => name.startsWith('store/app/')))
})

test('without a recovery key nothing is copied, and the monitor hears', async () => {
  let { host, night, told, roots } = await world()
  host.recipients = () => Promise.resolve([])
  await night().catch(() => {})
  equal(told.map(({ status }) => status), ['failed'])
  equal(roots, [])
})

test('a published erasure is required by a restore of an earlier night', async () => {
  let { host, night, back } = await world()
  await night()
  let event = { seq: 1, id: 'e', at: 1, addresses: [{ kind: 'app', id: 'a' }] }
  await publisher(host)(event)
  ok((await back()).length)
  host.witness.exclusions.get = () => Promise.resolve(undefined)
  let why = await back().catch((error: Error) => error.message)
  ok(String(why).includes('has no receipt'), String(why))
})

// The same physical format for app, Git and Operator stores. No fixture
// replaces the restore target or the snapshot import.
let recoveryWorld = async (refused?: string) => {
  let directory = durable(),
    operator = durable(),
    app = durable(),
    git = durable()
  let dir = makeGraph(directory), notes = makeGraph(app)
  let index = makeGraph(git, gitVocab)
  await dir.apply([
    { entity: { eid: 'space' }, space: { slug: 'team', store: 'team' } },
    {
      entity: { eid: 'notes' },
      app: { space: 'space', slug: 'notes', version: 0, access: 'private' },
    },
    {
      entity: { eid: 'gone' },
      app: { space: 'space', slug: 'gone', version: 0, access: 'private' },
    },
  ], { trusted: true })
  await notes.apply([
    { entity: { eid: 'note' }, doc: { title: 'kept' } },
    { entity: { eid: 'deleted' }, doc: { title: 'erased' } },
  ], { trusted: true })
  await operator.put('checkpoint', 'kept turn')
  await operator.setAlarm(42)
  let stores = new Map([
    [PLATFORM_STORE, directory],
    ['space', operator],
    ['team/notes', app],
    ['team/gone', app],
    [GIT_STORE, git],
  ])
  let ns = {
    idFromName: (name: string) => name,
    get: (id: unknown) => ({
      fetch: () => {
        throw new Error('no ordinary store call')
      },
      backupStorage: (ask: BackupAsk) =>
        id == refused
          ? Promise.resolve(
            Response.json({ refused: 'too little room' }, { status: 409 }),
          )
          : objectBackup(stores.get(String(id))!, ask),
    }),
  }
  let blobs = memoryBucket(), models = memoryBucket(), source = benches('old')
  let oldId = 'old-build-space-person'
  await blobs.bucket.put(`workbench/${oldId}/a.tar.gz`, 'workbench files')
  await blobs.bucket.put(`workbench/${oldId}/a.json`, '{}')
  await blobs.bucket.put('sha/photo', 'a photo')
  await blobs.bucket.put('team/.apps/gone/erased.txt', 'erased file')
  await models.bucket.put(
    'inference/apps/gone/executor/call/artifacts/x',
    'erased call',
  )
  let goneSha = sha256('erased file content'),
    keptSha = sha256('kept file content')
  await blobs.bucket.put(addressed(goneSha), 'erased file content')
  await blobs.bucket.put(addressed(keptSha), 'kept file content')
  await dir.apply(
    ['notes', 'gone'].map((app) => ({
      entity: { eid: `${app}-release` },
      deploy: {
        app,
        version: 1,
        files: JSON.stringify({
          'index.html': app === 'gone' ? goneSha : keptSha,
        }),
        message: `release of ${app}`,
      },
    })),
    { trusted: true },
  )
  let bytes = bucketObjects(blobs.bucket)
  let refs = held(dir)
  let who = { name: 'Fixture', email: 'fixture@example.test' }
  let pending: (() => Promise<void>)[] = []
  let loan: GitLoan = {
    store: () => index,
    purge: () => Promise.reject(new Error('not collecting the source')),
    blobs: () => bytes,
    raw: () => bytes,
    memory: git,
    origin: (slug) => `https://${slug}.example.test`,
    committer: who,
    pseudonym: 'example.test',
    called: () => who.name,
    own: (paths) => paths,
    note: () => 'release',
    report: (error) => {
      throw error
    },
    later: (work) => void pending.push(work),
  }
  await importReleases(loan, refs, 'notes')
  await importReleases(loan, refs, 'gone')
  for (let work of pending) await work()
  let tip = (await refAt(refs, 'space'))!
  await refreshSpacePack(loan, refs, { eid: 'space', store: 'team' }, tip)
  let db = d1(), key = toBase64(new Uint8Array(32).fill(17))
  let vault = d1Vault(db, vaultKey(key))
  await vault.seal('keep', { handle: 'kept handle', value: 'kept secret' })
  await vault.seal('erase', { handle: 'gone handle', value: 'gone secret' })
  let erased = (await vault.rows()).find(([eid]) => eid === 'erase')!
  let w = await world(undefined, {
    stores: { STORE: ns, BUILDER: ns },
    files: {
      BLOBS: blobs.bucket,
      MODEL_RECEIPTS: models.bucket,
      ...source.classes,
      directory: readDirectory(dir),
      lent: {
        read: () =>
          Promise.resolve([{
            entity: { eid: 'loan' },
            lent: { within: 'space', to: 'person' },
          }]),
      },
    },
    vault: {
      vault,
      yakExport: async () => ({
        text: await packed({ secrets: [], worker: { VAULT_KEY: key } }, [
          recipient,
        ]),
        keys: ['VAULT_KEY'],
      }),
    },
  })
  return {
    ...w,
    tip,
    vaultKey: key,
    goneSha,
    keptSha,
    blobs,
    directory,
    async exclude() {
      await publisher(w.host)({
        seq: 1,
        id: 'erasures',
        at: w.host.clock!.now(),
        addresses: [
          { kind: 'app', id: 'gone' },
          { kind: 'row', id: 'notes/deleted' },
          { kind: 'credential', id: `erase/${sha256(erased[1])}` },
        ],
      })
    },
    [Symbol.dispose]() {
      for (let s of new Set(stores.values())) s[Symbol.dispose]()
      db[Symbol.dispose]()
    },
  }
}

let makeGraph = (s: ReturnType<typeof durable>, words = vocab) => {
  let sql = driver(s)
  let kept = storageSql(sql, words, { derived: directoryDerived })
  kept.install()
  for (let statement of ddl(words)) sql.query(statement)
  return stagedStore(
    sql,
    () => ({ vocab: words, options: { derived: directoryDerived } }),
  ).graph()
}
let benches = (prefix: string) => {
  let heads = new Map<string, Head>()
  return {
    heads,
    classes: {
      WORKBENCH: {
        idFromName: (name: string) => `${prefix}-${name}`,
        get: (id: unknown) =>
          ({
            adopt: (head: Head) =>
              Promise.resolve(void heads.set(String(id), head)),
          }) as unknown as Box,
      },
    },
  }
}
let target = () => {
  let stores = new Map<string, ReturnType<typeof open>>()
  let blobs = memoryBucket(), models = memoryBucket(), bench = benches('new')
  let db = d1(), vault: D1Vault
  let discarded = false, reserved = false
  let clear = () => {
    for (let sql of stores.values()) sql.close()
    stores.clear()
    blobs.held.clear()
    models.held.clear()
    bench.heads.clear()
    db[Symbol.dispose]()
  }
  let workspace: Workspace = {
    reserve() {
      if (
        reserved || stores.size || blobs.held.size || models.held.size ||
        bench.heads.size
      ) {
        return Promise.reject(new Error('target is not empty'))
      }
      reserved = true
      return Promise.resolve()
    },
    discard() {
      clear()
      discarded = true
      return Promise.resolve()
    },
    store(address) {
      let sql = open(':memory:')
      stores.set(address.handle, sql)
      return stagedStore(
        sql,
        () => ({
          vocab: address.kind === 'git' ? gitVocab : vocab,
          options: { derived: directoryDerived },
        }),
      )
    },
    vault: (key) => vault = d1Vault(db, vaultKey(key)),
    blobs: blobs.bucket,
    models: models.bucket,
    workbenches: bench.classes,
    origin: (slug) => `https://${slug}.example.test`,
  }
  return {
    workspace,
    stores,
    blobs,
    models,
    bench,
    get discarded() {
      return discarded
    },
    get vault() {
      return vault
    },
    [Symbol.dispose]() {
      if (!discarded) clear()
    },
  }
}

let held = (g: Graph): Held => ({
  read: async (q) => await g.read(q),
  write: async (rows) => await g.apply(rows, { trusted: true }),
})

let graphAt = (sql: Driver, words = vocab) =>
  stagedStore(
    sql,
    () => ({ vocab: words, options: { derived: directoryDerived } }),
  )
    .graph()

test('a verified night restores objects, vault and workbench without erased rows, history or bytes', async () => {
  using w = await recoveryWorld()
  await w.night()
  await w.exclude()
  using to = target()
  let { value } = await recoverPlatform(
    w.recovery(),
    identity,
    () => Promise.resolve(to.workspace),
    (_root, error) => {
      throw error
    },
  )
  equal(
    [...to.stores.keys()].sort(),
    ['space', 'team/notes', 'yak/git', PLATFORM_STORE].sort(),
  )
  let dir = graphAt(to.stores.get(PLATFORM_STORE)!)
  let notes = graphAt(to.stores.get('team/notes')!)
  equal((await dir.read(line`.app`)).map((row) => row.entity.eid), ['notes'])
  equal((await notes.read(line`.doc`)).map((row) => row.entity.eid), ['note'])
  equal(await notes.storage.trash!(['deleted']), [])
  equal(
    logFor({ storage: storageSql(to.stores.get('team/notes')!, vocab), vocab })
      .history('deleted'),
    [],
  )
  equal(await to.vault.read('erase'), undefined)
  equal(await to.vault.read('keep'), {
    handle: 'kept handle',
    value: 'kept secret',
  })
  equal(to.models.held.size, 0)
  ok(!to.blobs.held.has('team/.apps/gone/erased.txt'))
  equal(new TextDecoder().decode(to.blobs.held.get('sha/photo')), 'a photo')
  let tip = (await refAt(held(dir), 'space'))!
  ok(tip && tip !== w.tip)
  let index = graphAt(to.stores.get(GIT_STORE)!, gitVocab)
  equal(await index.read(line`.gitobj&.entity.eid=${w.tip}`), [])
  let from = objects(index, bodies(bucketObjects(to.blobs.bucket)))
  let reached = await from.reach([tip])
  ok(!reached.includes(w.tip))
  ok(!to.blobs.held.has(addressed(w.goneSha)))
  ok(to.blobs.held.has(addressed(w.keptSha)))
  let head = to.bench.heads.get('new-build-space-person')!
  equal(
    new TextDecoder().decode(to.blobs.held.get(head.key)),
    'workbench files',
  )
  let installed = new Map<string, ReturnType<typeof durable>>()
  let ns = {
    idFromName: (name: string) => name,
    get: (id: unknown) => {
      let store = durable()
      installed.set(String(id), store)
      return {
        fetch: () => {
          throw new Error('store booted')
        },
        restoreStorage: async (body: ReadableStream<Uint8Array>) =>
          await beforeBackup(
            [{ storage: store }, { RESTORE: 'on' }],
            RESTORE_METHOD,
            [body],
            () => Promise.reject('store booted'),
          ) as Response,
      }
    },
  }
  try {
    await installStores(value, ({ handle }) => to.stores.get(handle)!, {
      STORE: ns,
      BUILDER: ns,
      name: ({ handle }) => handle,
    })
    let operator = installed.get('space')!
    equal(operator.kv.get('checkpoint'), 'kept turn')
    equal(await operator.getAlarm(), null)
    equal(
      [...value.stores].find(([address]) => address.kind === 'operator')?.[1]
        .alarm,
      42,
    )
    equal(
      (await graphAt(driver(installed.get('team/notes')!)).read(line`.doc`))
        .map((row) => row.entity.eid),
      ['note'],
    )
  } finally {
    for (let store of installed.values()) store[Symbol.dispose]()
  }
})

test('a night missing one store restores every other and names it', async () => {
  using w = await recoveryWorld('team/notes')
  await w.night()
  equal(w.told.map(({ status }) => status), ['incomplete'])
  using to = target()
  let { value } = await recoverPlatform(
    w.recovery(),
    identity,
    () => Promise.resolve(to.workspace),
    (_root, error) => {
      throw error
    },
  )
  equal(value.missing, [{ name: 'app team/notes', reason: 'too little room' }])
  ok(to.stores.has('space') && !to.stores.has('team/notes'))
  equal(new TextDecoder().decode(to.blobs.held.get('sha/photo')), 'a photo')
})

test('without the Git store no night is made', async () => {
  using w = await recoveryWorld(GIT_STORE)
  await throws(() => w.night(), 'too little room')
  equal(w.roots, [])
})

test('a night whose replies were lost restores whole', async () => {
  using w = await recoveryWorld()
  let { host } = w, { fetch } = host, { anchor } = host.witness
  let seen = new Set<string | null>()
  // The waits between uploads pass at once; an upload's own timeout, longer
  // than any of them, keeps its length.
  host.clock = {
    ...host.clock!,
    after: (ms, run) => system.after(ms > 16_000 ? ms : 0, run),
  }
  // Every part is stored, and the first answer for each never arrives.
  host.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    let answer = await fetch!(input, init)
    let part = new Headers(init?.headers).get('content-md5')
    if (init?.method != 'PUT' || seen.has(part)) return answer
    seen.add(part)
    throw new TypeError('connection lost')
  }) as typeof fetch
  let anchored = 0
  host.witness.anchor = (night) => ({
    record: async (root) => {
      if (!anchored++) {
        await anchor(night).record(root)
        throw new Error('no answer')
      }
      equal(root, w.roots[0])
    },
  })
  await throws(() => w.night(), 'no answer')
  await w.night()
  ok(seen.size > 1)
  equal([w.roots.length, anchored], [1, 2])
  using to = target()
  let { value } = await recoverPlatform(
    w.recovery(),
    identity,
    () => Promise.resolve(to.workspace),
    (_root, error) => {
      throw error
    },
  )
  equal(value.missing, [])
  equal(to.stores.size, 5)
})

for (let fault of ['corrupt', 'missing', 'expired']) {
  test(`a ${fault} candidate leaves nothing before the next night is restored`, async () => {
    using w = await recoveryWorld()
    await w.night()
    w.advance((fault === 'expired' ? 13 : 1) * 86400000)
    await w.blobs.bucket.put('new-candidate.txt', 'only the second night')
    await w.night()
    let [old, fresh] = w.roots
    let options = w.recovery(fault === 'expired' ? [old, fresh] : [fresh, old])
    let expected = fault === 'expired' ? fresh : old
    let get = options.destination.get
    // Break a late payload, not the root: data has already been staged.
    if (fault !== 'expired') {
      let { root, anchor } = options.candidates[0]
      let reads: [string, string][] = []
      let copy = await restore(
        root,
        options,
        {
          get(name, version) {
            reads.push([name, version])
            return get(name, version)
          },
        },
        anchor,
        identity,
        options.evidence,
        options.now,
      )
      for await (let entry of copy.entries) {
        await entry.body.pipeTo(new WritableStream())
      }
      let [name, version] = reads.at(-1)!
      options.destination.get = async (key, id) => {
        if (key !== name || id !== version) return await get(key, id)
        if (fault === 'missing') throw new Error('missing part')
        let bad = (await get(key, id)).slice()
        bad[0] ^= 1
        return bad
      }
    }
    using first = target()
    using next = target()
    let attempts = 0, rejected: unknown[] = []
    let result = await recoverPlatform(
      options,
      identity,
      () =>
        Promise.resolve(
          (++attempts === 1 && fault !== 'expired' ? first : next).workspace,
        ),
      (_root, error) => {
        rejected.push(error)
        console.error(error)
      },
    )
    equal(result.root, expected)
    equal(rejected.length, 1)
    equal(first.discarded, fault !== 'expired')
    equal([
      first.stores.size,
      first.blobs.held.size,
      first.models.held.size,
      first.bench.heads.size,
    ], [0, 0, 0, 0])
    equal(next.blobs.held.has('new-candidate.txt'), fault === 'expired')
  })
}

test('a nonempty target is refused and left untouched', async () => {
  using w = await recoveryWorld()
  await w.night()
  using to = target()
  await to.blobs.bucket.put('existing', 'leave it')
  let rejected: unknown[] = []
  await throws(
    () =>
      recoverPlatform(
        w.recovery(),
        identity,
        () => Promise.resolve(to.workspace),
        (_root, error) => rejected.push(error),
      ),
    'no complete',
  )
  ok(String(rejected[0]).includes('not empty'))
  equal([to.blobs.held.size, to.stores.size, to.discarded], [1, 0, false])
})

// A whole platform behind its one switch, as the composed Worker answers it.
let heldPlatform = () => {
  let blobs = memoryBucket(), models = memoryBucket(), bench = benches('new')
  let db = d1(), objects = new Map<string, ReturnType<typeof durable>>()
  let ran: string[] = []
  let Store: Deferred = {
    base: Object,
    before: beforeBackup,
    methods: ['fetch', 'alarm', RESTORE_METHOD],
    load: () =>
      Promise.resolve(() => ({
        fetch: () => Promise.resolve(new Response('store')),
        alarm: () => Promise.resolve(void ran.push('alarm')),
      })),
  }
  let yak = compose({ plugins: ['yak'] }, {
    yak: {
      hold: restoreHold,
      classes: { Store },
      routes: () => [{
        method: '*',
        path: '*',
        handle: () => new Response('page'),
      }],
      queue: () => () => Promise.resolve(void ran.push('queue')),
    },
  })
  let env: Record<string, unknown> = {
    RESTORE: 'on',
    RESTORE_KEY: 'restore key',
    BLOBS: blobs.bucket,
    MODEL_RECEIPTS: models.bucket,
    ...bench.classes,
  }
  let object = (name: string, bound = env) => {
    if (!objects.has(name)) objects.set(name, durable())
    return new yak.classes.Store({ storage: objects.get(name) }, bound) as {
      fetch(request: Request): Promise<Response>
      alarm(): Promise<void>
    }
  }
  env.STORE = env.BUILDER = {
    idFromName: (name: string) => name,
    get: (name: unknown) => object(String(name)),
  }
  let ask = (path: string, bound = env, init?: RequestInit) =>
    yak.default.fetch(new Request(`https://held.test${path}`, init), bound)
  return {
    blobs,
    models,
    bench,
    db,
    objects,
    ran,
    env,
    object,
    ask,
    queue: (bound = env) =>
      yak.default.queue!({}, bound, { waitUntil: () => {} }),
    fetch:
      ((url: URL, init?: RequestInit) =>
        yak.default.fetch(new Request(url, init), env)) as typeof fetch,
    [Symbol.dispose]() {
      for (let s of objects.values()) s[Symbol.dispose]()
      db[Symbol.dispose]()
    },
  }
}

// ./restore-local.ts without its files on disk.
let memoryWorkspace = (
  resources: RemotePlatform['resources'],
): LocalWorkspace => {
  let stores = new Map<StoreAddress, ReturnType<typeof open>>()
  let staged = new Map<StoreAddress, StagedStore>()
  let close = () => {
    for (let sql of stores.values()) sql.close()
    stores.clear()
    return Promise.resolve()
  }
  return {
    ...resources,
    store(address) {
      let sql = open(':memory:')
      let store = stagedStore(sql, () => ({
        vocab: address.kind === 'git' ? gitVocab : vocab,
        options: { derived: directoryDerived },
      }))
      stores.set(address, sql)
      staged.set(address, store)
      return store
    },
    graphs: () => stagedGraphs(staged),
    install: (night, to) => installStores(night, (a) => stores.get(a)!, to),
    discard: async () => {
      await resources.discard()
      await close()
    },
    close,
  }
}

test('a night is restored through the held door, and nothing runs until the hold is lifted', async () => {
  using w = await recoveryWorld()
  using to = heldPlatform()
  let commit = 'c'.repeat(40)
  w.host.commit = () => Promise.resolve(commit)
  await graphAt(driver(w.directory)).apply([{
    entity: { eid: 'run' },
    effect: {
      handler: 'mail_post',
      target: 'notes',
      state: 'pending',
      kind: 'created',
      attempts: 0,
      at: '2026-03-01T00:00:00Z',
    },
  }], { trusted: true })
  await w.night()
  let shown: Found[] = [], rejected: string[] = []
  let restoring = (agree: boolean, build = commit, key = 'restore key') =>
    restoreNight({
      options: w.recovery(),
      identity,
      commit: build,
      through: w.host.clock!.now!(),
      remote: { origin: 'https://held.test', key, fetch: to.fetch },
      vault: (vault) => d1Vault(to.db, vaultKey(vault)),
      origin: (slug) => `https://${slug}.example.test`,
      name: ({ handle }) => handle,
      workspace: memoryWorkspace,
      agree: (found) => (shown.push(found), Promise.resolve(agree)),
      rejected: (_root, error) => rejected.push(String(error)),
    })

  // Another build's words, or a caller without the key, restores nothing.
  await throws(() => restoring(true, 'd'.repeat(40)), 'no complete')
  ok(rejected.pop()!.includes(`written by commit ${commit}`))
  equal(
    (await to.ask('/_restore/blobs/list', to.env, { method: 'POST' })).status,
    403,
  )
  // An owner who declines leaves the account empty.
  equal(await restoring(false), undefined)
  equal([to.blobs.held.size, to.objects.size, to.bench.heads.size], [0, 0, 0])

  let found = (await restoring(true))!
  equal(rejected, [])
  equal(found.inventory.commit, commit)
  equal(
    [...shown[0].owed.values()].flat().map(({ eid, what }) => [eid, what]),
    [['run', 'mail_post']],
  )
  let dir = graphAt(driver(to.objects.get(PLATFORM_STORE)!))
  equal(await dir.read(line`.effect.state=pending`), [])
  equal(to.objects.get('space')!.kv.get('checkpoint'), 'kept turn')
  for (let store of to.objects.values()) equal(await store.getAlarm(), null)
  equal(new TextDecoder().decode(to.blobs.held.get('sha/photo')), 'a photo')
  equal([...to.blobs.held.keys()].filter((k) => k.startsWith('.restore/')), [])
  equal(await d1Vault(to.db, vaultKey(w.vaultKey)).read('keep'), {
    handle: 'kept handle',
    value: 'kept secret',
  })
  equal(to.bench.heads.size, 1)

  // Installed is not promoted: the same switch still refuses everything.
  equal((await to.ask('/')).status, 503)
  equal(
    (await to.object('space').fetch(new Request('https://x.test'))).status,
    503,
  )
  // Its alarm is kept for later, never failed until the runtime drops it.
  await to.object('space').alarm()
  ok((await to.objects.get('space')!.getAlarm())! > Date.now())
  await throws(() => to.queue(), 'held')
  equal(to.ran, [])

  // Lifting it serves, runs work, and ends imports.
  let { RESTORE: _, ...live } = to.env
  equal(await (await to.ask('/', live)).text(), 'page')
  equal(await (await to.ask('/_restore/blobs/list', live)).text(), 'page')
  await to.object('space', live).alarm()
  await to.queue(live)
  equal(to.ran, ['alarm', 'queue'])
})
