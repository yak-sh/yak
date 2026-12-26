import { equal, ok, test, throws } from '@yaks/testing'
import { CallFailed } from '@yaks/outside'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import {
  backup,
  CIPHERTEXT_BYTES,
  type Payload,
  restore,
  type Reuse,
  type Root,
} from './mod.ts'
import { type Job, provision } from './b2.ts'
import { type S3, s3, type S3Key } from './s3.ts'
import { b2, DAY, MASTER } from './b2_fixture_test.ts'

let identity = await generateIdentity()
let recipient = await identityToRecipient(identity)
let retention = { lockDays: 25, hideAfterDays: 18, deleteAfterDays: 7 }
let jobs: Job[] = [
  { name: 'write', work: 'write', prefix: 'yaks/' },
  { name: 'read', work: 'read', prefix: 'yaks/' },
]

// A provisioned account, and its writer and reader over `ask`.
let opened = async () => {
  let account = b2()
  let made: Record<string, { key: S3Key; at: S3 }> = {}
  await provision(
    MASTER,
    { bucket: 'example-backups', retention, jobs },
    (job, key, at) => {
      made[job.name] = { key, at }
      return Promise.resolve()
    },
    account.fetch,
  )
  account.sent.length = 0
  let over = (job: string, ask: typeof fetch = account.fetch, key?: S3Key) =>
    s3(made[job].at, {
      key: () => key ?? made[job].key,
      fetch: ask,
      clock: account.clock,
    })
  let soon = (days: number) =>
    new Date(account.clock.now() + days * DAY).toISOString()
  return { account, made, over, soon }
}
let bytes = (text: string) => new TextEncoder().encode(text)
let text = (body: Uint8Array) => new TextDecoder().decode(body)

let versions = await opened()
test('hidden and superseded versions are read back by their exact ID', async () => {
  let { over, soon, account, made } = versions
  let write = over('write'), read = over('read')
  let first = await write.put('a b+c', bytes('one'), soon(25))
  let second = await write.put('a b+c', bytes('two'), soon(25))
  // The writer hides the name, as a delete with no version does.
  let { AwsClient } = await import('aws4fetch')
  let signed = await new AwsClient({
    ...made.write.key,
    service: 's3',
    region: made.write.at.region,
  }).sign(`${made.write.at.endpoint}/example-backups/yaks/a%20b%2Bc`, {
    method: 'DELETE',
    headers: {
      'x-amz-content-sha256':
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    },
  })
  equal((await account.fetch(signed)).status, 204)
  equal(text(await read.get('a b+c', first)), 'one')
  equal(text(await read.get('a b+c', second)), 'two')
  await throws(() => read.get('a b+c', 'v-none'), '404 NoSuchVersion')
  await throws(() => read.get('a b+c', ''), 'exact version')
})

let split = await opened()
test('the writer cannot read, and the reader cannot write', async () => {
  let { over, soon } = split
  let version = await over('write').put('part', bytes('x'), soon(1))
  await throws(() => over('write').get('part', version), '403 AccessDenied')
  await throws(
    () => over('read').put('part', bytes('y'), soon(1)),
    '403 AccessDenied',
  )
})

let denied = await opened()
test('a refused key is said once, in the code alone', async () => {
  let { over, soon, account } = denied
  let gone = over('write', account.fetch, {
    accessKeyId: 'gone',
    secretAccessKey: 'hush',
  })
  let e = await gone.put('part', bytes('x'), soon(1)).catch((e) => e)
  equal(e.message, 'S3 refused to write: 401 InvalidAccessKeyId')
  ok(!(e instanceof CallFailed))
  equal(account.sent.length, 1)
})

let lost = await opened()
test('an upload whose answer was lost goes up again under a new name', async () => {
  let { over, soon, account } = lost
  let drops = 2
  let write = over('write', async (input, init) => {
    let res = await account.fetch(input, init)
    if (drops-- > 0) throw new TypeError('connection reset')
    return res
  })
  let pinned: Root | undefined
  let root = await backup(
    {
      id: 'site',
      compatibility: 'v1',
      entries: (async function* () {
        yield { name: 'store', open: () => new Blob(['rows']).stream() }
      })(),
    },
    write,
    { record: (r) => (pinned = r, Promise.resolve()) },
    [recipient],
    { clock: account.clock, expiresAt: soon(12) },
  )
  let names = account.versions().map((v) => v.name)
  equal([names.length, new Set(names).size], [5, 5]) // two lost, three kept
  ok(account.versions().every((v) => v.hiddenAt == null))
  let back = await restore(
    root,
    { source: 'site' },
    over('read'),
    { read: () => Promise.resolve(pinned) },
    identity,
    undefined,
    account.clock.now,
  )
  for await (let entry of back.entries) {
    equal(await new Response(entry.body).text(), 'rows')
  }
})

let faulty = await opened()
let stored = await faulty.over('write').put('p', bytes('body'), faulty.soon(1))
let answering = (...replies: (() => Response)[]) => {
  let asked = 0
  let ask: typeof fetch = (input, init) => {
    let reply = replies[asked++]
    return reply ? Promise.resolve(reply()) : faulty.account.fetch(input, init)
  }
  return { ask, asked: () => asked }
}
let named = (version: string, length?: number) => ({
  headers: {
    'x-amz-version-id': version,
    ...length == null ? {} : { 'content-length': String(length) },
  },
})

test('a read cut short or met by a failure is asked for again', async () => {
  let { ask, asked } = answering(
    () => new Response(null, { status: 503 }),
    () => new Response('bo', named(stored, 4)),
  )
  equal(text(await faulty.over('read', ask).get('p', stored)), 'body')
  equal(asked(), 3)
})

test('a read answered with another version is refused at once', async () => {
  let { ask, asked } = answering(() => new Response('new', named('v-other')))
  await throws(
    () => faulty.over('read', ask).get('p', stored),
    'another version',
  )
  equal(asked(), 1)
})

test('a read past the part limit is refused, and not asked for again', async () => {
  let big = () =>
    new Response(new Uint8Array(CIPHERTEXT_BYTES + 1), named(stored))
  let { ask, asked } = answering(big, big, big)
  await throws(
    () => faulty.over('read', ask).get('p', stored),
    'exceeds ciphertext limit',
  )
  equal(asked(), 1)
})

test('a write with no version in its answer, or a redirect, is refused', async () => {
  let { ask } = answering(
    () => new Response(null),
    () =>
      new Response(null, {
        status: 307,
        headers: { location: 'https://evil.example' },
      }),
  )
  let write = faulty.over('write', ask)
  await throws(() => write.put('q', bytes('x'), faulty.soon(1)), 'no version')
  await throws(() => write.put('q', bytes('x'), faulty.soon(1)), '307')
})

let kept = await opened()
test('an upload the bucket would not keep long enough is never sent', async () => {
  let { over, soon, account } = kept
  await throws(
    () => over('write').put('p', bytes('x'), soon(25.01)),
    'locks a version 25 days',
  )
  await throws(() => over('write').put('p', bytes('x'), 'never'), 'not until')
  equal(account.sent.length, 0)
})

let overwritten = await opened()
test('an overwritten version lasts its full lock, then every copy expires', async () => {
  let { over, soon, account } = overwritten
  let version = await over('write').put('p', bytes('good'), soon(25))
  account.days(1)
  await over('write').put('p', bytes('bad'), soon(25))
  account.days(23)
  equal(text(await over('read').get('p', version)), 'good')
  account.days(3) // 27 after the first upload, 26 after the second
  await throws(() => over('read').get('p', version), 'NoSuchVersion')
  equal(account.versions(), [])
})

let nightly = await opened()
test('a night restores in its last day with a part reused from 13 days before', async () => {
  let { over, soon, account } = nightly
  let cache = new Map<string, Payload>()
  let reuse: Reuse = {
    get: (key) => Promise.resolve(cache.get(key)),
    put: (key, payload) => Promise.resolve(void cache.set(key, payload)),
  }
  let reads = async (root: Root) => {
    let back = await restore(
      root,
      { source: 'site' },
      over('read'),
      { read: () => Promise.resolve(root) },
      identity,
      undefined,
      account.clock.now,
    )
    for await (let entry of back.entries) {
      equal(await new Response(entry.body).text(), 'same')
    }
  }
  let opens = 0
  let night = async () => {
    let root = await backup(
      {
        id: 'site',
        compatibility: 'v1',
        entries: (async function* () {
          yield {
            name: 'file',
            revision: 'r1',
            open: () => (opens++, new Blob(['same']).stream()),
          }
        })(),
      },
      over('write'),
      { record: () => Promise.resolve() },
      [recipient],
      {
        clock: account.clock,
        expiresAt: soon(12),
        retainUntil: soon(25),
        reuse,
      },
    )
    return root
  }
  await night()
  account.days(13)
  let last = await night()
  equal(opens, 1) // the first night's part, reused for the last time
  account.days(1)
  await night()
  equal(opens, 2)
  account.days(10)
  await reads(last) // in its last day, its reused part 24 days old
})
