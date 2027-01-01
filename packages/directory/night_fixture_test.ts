// A platform with something of every kind in it, its nights copied to an S3
// bucket in memory, for the tests that make and restore one.
import { type Recovery, restore, type Root } from '@yaks/backup'
import type { Receipt as Sent } from '@yaks/backup/exclusions'
import { type Receipt, step, STEP_MS } from '@yaks/backup/nightly'
import { s3 } from '@yaks/backup/s3'
import { bucketObjects } from '@yaks/blob'
import { addressed } from '@yaks/blob/pin'
import {
  type GitLoan,
  type Held,
  importReleases,
  refAt,
  refreshSpacePack,
} from '@yaks/git/app-source'
import type { Graph } from '@yaks/graph'
import { memoryBucket } from '@yaks/blob/memory'
import { type BackupAsk, objectBackup } from '@yaks/durable-object/backup'
import { system } from '@yaks/fp'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import { durable } from '../durable-object/testing.ts'
import { fixture } from './backup_fixture_test.ts'
import { type BackupHost, nightlyBackup, publisher } from './nightly-backup.ts'
import { d1Vault, vaultKey } from '@yaks/d1'
import { driver } from '@yaks/durable-object/sql'
import { toBase64 } from '@yaks/fp'
import { sha256 } from '@yaks/graph/sha256'
import { ddl } from '@yaks/journal'
import type { Box } from '@yaks/sandbox/cloudflare'
import type { Head } from '../sandbox/recovery.ts'
import { packed } from '@yaks/secrets/export'
import type { Driver } from '@yaks/sql'
import { storage as storageSql } from '@yaks/sqlite'
import { d1 } from '../d1/testing.ts'
import { GIT_STORE } from './backup-source.ts'
import { directoryDerived } from './directory-derived.ts'
import { readDirectory } from './restore-git.ts'
import { stagedStore } from './restore-stores.ts'
import { gitVocab, vocab } from './restore_fixture_test.ts'

export let identity = await generateIdentity()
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

export let world = async (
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

// The same physical format for app, Git and Operator stores. No fixture
// replaces the restore target or the snapshot import.
export let recoveryWorld = async (refused?: string, legacyOperator = false) => {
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
  if (legacyOperator) {
    await makeGraph(operator).apply([{
      entity: { eid: 'operator-note' },
      doc: { title: 'kept turn' },
    }], { trusted: true })
    let sql = driver(operator)
    for (
      let [kind, name] of [
        ['trigger', 'entity_series_insert'],
        ['trigger', 'entity_series_update'],
        ['index', 'entity_num_prefix'],
      ] as const
    ) sql.query({ t: 'drop', kind, name, ifExists: true })
    sql.query({ t: 'alter table', table: 'entity', drop: 'prefix' })
  }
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
export let benches = (prefix: string) => {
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
export let held = (g: Graph): Held => ({
  read: async (q) => await g.read(q),
  write: async (rows) => await g.apply(rows, { trusted: true }),
})

export let graphAt = (sql: Driver, words = vocab) =>
  stagedStore(
    sql,
    () => ({ vocab: words, options: { derived: directoryDerived } }),
  )
    .graph()
