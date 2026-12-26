// A whole night of the platform's backup, from its stores, vault, workbenches
// and files to an S3 bucket in memory, and back.
import { restore, type Root } from '@yaks/backup'
import type { Receipt as Sent } from '@yaks/backup/exclusions'
import { type Receipt, step, STEP_MS } from '@yaks/backup/nightly'
import { s3 } from '@yaks/backup/s3'
import { bucketObjects } from '@yaks/blob'
import { memoryBucket } from '@yaks/blob/memory'
import { type BackupAsk, objectBackup } from '@yaks/durable-object/backup'
import { system } from '@yaks/fp'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { equal, ok, test } from '@yaks/testing'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import { durable } from '../durable-object/testing.ts'
import { fixture } from './backup_fixture_test.ts'
import { type BackupHost, nightlyBackup, publisher } from './nightly-backup.ts'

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
  return ask as typeof fetch
}

let world = async (refused?: string) => {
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
  let host = {
    to,
    key: () => ({ accessKeyId: 'k', secretAccessKey: 's' }),
    fetch: storage(),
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
  } as unknown as BackupHost
  let night = async () => {
    // A host of its own for each step, as each is a call of its own.
    for (let steps = 1;; steps++) {
      if (!(await step(nightlyBackup(host))).more) return steps
    }
  }
  let back = async () => {
    let root = roots.at(-1)!
    let restored = await restore(
      root,
      { source: 'yaks.app' },
      s3({ ...to, prefix: 'yaks/nights/' }, host),
      { read: () => Promise.resolve(root) },
      identity,
      {
        destination: s3({ ...to, prefix: 'yaks/erasures/' }, host),
        witness: host.witness.exclusions,
      },
      host.clock!.now,
    )
    let names: string[] = []
    for await (let entry of restored.entries) {
      names.push(entry.name)
      await new Response(entry.body).arrayBuffer()
    }
    return names
  }
  return { host, night, back, told, roots }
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
