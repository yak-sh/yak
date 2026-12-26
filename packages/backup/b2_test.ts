import { equal, test, throws } from '@yaks/testing'
import { authorize, type Job, lockOf, provision, ruleOf } from './b2.ts'
import type { S3Key } from './s3.ts'
import { API, b2, MASTER } from './b2_fixture_test.ts'

let retention = { lockDays: 25, hideAfterDays: 18, deleteAfterDays: 7 }
let jobs: Job[] = [
  { name: 'yaks-write', work: 'write', prefix: 'yaks/' },
  { name: 'yaks-read', work: 'read', prefix: 'yaks/' },
  { name: 'homelab-write', work: 'write', prefix: 'homelab/' },
]
let setup = { bucket: 'example-backups', retention, jobs }
let keeping = () => {
  let kept: [string, S3Key, string][] = []
  return {
    kept,
    keep: (job: Job, key: S3Key, at: { prefix: string }) => {
      kept.push([job.name, key, at.prefix])
      return Promise.resolve()
    },
  }
}
// The account's answer to one call, changed on the way back.
let changed = (
  account: ReturnType<typeof b2>,
  call: string,
  // deno-lint-ignore no-explicit-any
  change: (body: any, req: Request) => void,
): typeof fetch =>
async (input, init) => {
  let req = new Request(input, init)
  let res = await account.fetch(input, init)
  if (!req.url.endsWith(call)) return res
  let body = await res.json()
  change(body, req)
  return Response.json(body, { status: res.status })
}

test('provision makes a private expiring bucket and a key held to each job', async () => {
  let account = b2(), { kept, keep } = keeping()
  let at = await provision(MASTER, setup, keep, account.fetch)
  equal([at.region, at.bucket], ['us-west-004', 'example-backups'])
  equal(account.buckets.map((b) => [b.bucketType, b.lifecycleRules]), [
    ['allPrivate', [ruleOf(retention)]],
  ])
  equal(
    account.buckets[0].fileLockConfiguration.value.defaultRetention,
    lockOf(retention),
  )
  equal(
    kept.map(([name, key, prefix]) => {
      let { capabilities, namePrefix, bucketIds } = account.keys.get(
        key.accessKeyId,
      )!
      return [name, prefix, namePrefix, capabilities, bucketIds]
    }),
    [
      ['yaks-write', 'yaks/', 'yaks/', ['writeFiles'], ['bucket-1']],
      ['yaks-read', 'yaks/', 'yaks/', ['readFiles'], ['bucket-1']],
      ['homelab-write', 'homelab/', 'homelab/', ['writeFiles'], ['bucket-1']],
    ],
  )
  await provision(MASTER, setup, keep, account.fetch)
  equal(account.buckets.length, 1)
})

test('a key Backblaze does not know is refused without repeating it', async () => {
  let e = await authorize(
    { keyId: 'master', applicationKey: 'wrong' },
    b2().fetch,
  )
    .catch((e) => e)
  equal(e.message, 'Backblaze refused to sign in: 401 unauthorized')
})

for (
  let [field, host] of [
    ['apiUrl', 'https://api004.backblazeb2.com.evil.example'],
    ['apiUrl', 'http://api004.backblazeb2.com'],
    ['s3ApiUrl', 'https://s3.us-west-004.evil.example'],
  ]
) {
  test(`the account's token is never sent on when ${field} is ${host}`, async () => {
    let account = b2()
    let ask = changed(account, 'b2_authorize_account', (body) => {
      body.apiInfo.storageApi[field] = host
    })
    await throws(
      () => provision(MASTER, setup, keeping().keep, ask),
      'not its own',
    )
    equal(account.sent.length, 1)
  })
}

test('a redirected sign-in is refused, not followed', async () => {
  let modes: unknown[] = []
  await throws(
    () =>
      authorize(MASTER, (_, init) => {
        modes.push(init?.redirect)
        return Promise.resolve(
          new Response(null, {
            status: 302,
            headers: { location: 'https://evil.example' },
          }),
        )
      }),
    '302',
  )
  equal(modes, ['manual'])
})

test('a setup key that is limited, or cannot make keys, makes nothing', async () => {
  let account = b2(), master = account.keys.get(MASTER.keyId)!
  master.namePrefix = 'yaks/'
  await throws(
    () => provision(MASTER, setup, keeping().keep, account.fetch),
    'limited to a bucket or a prefix',
  )
  master.capabilities = ['listBuckets', 'writeBuckets']
  await throws(
    () => provision(MASTER, setup, keeping().keep, account.fetch),
    'lacks readBucketRetentions, writeBucketRetentions, writeKeys, deleteKeys',
  )
  equal(account.buckets.length, 0)
})

test('an existing bucket that is public or expires otherwise is refused', async () => {
  let account = b2(), { keep, kept } = keeping()
  await provision(MASTER, { ...setup, jobs: [] }, keep, account.fetch)
  let [bucket] = account.buckets
  bucket.bucketType = 'allPublic'
  await throws(
    () => provision(MASTER, setup, keep, account.fetch),
    'not private',
  )
  bucket.bucketType = 'allPrivate'
  bucket.lifecycleRules = [{ fileNamePrefix: '', daysFromHidingToDeleting: 1 }]
  await throws(
    () => provision(MASTER, setup, keep, account.fetch),
    'other lifecycle rules',
  )
  bucket.lifecycleRules = [ruleOf(retention) as Record<string, number | string>]
  let lock = bucket.fileLockConfiguration.value
  lock.defaultRetention = {
    mode: 'governance',
    period: { duration: 1, unit: 'days' },
  }
  await throws(
    () => provision(MASTER, setup, keep, account.fetch),
    'locks its files otherwise',
  )
  lock.isFileLockEnabled = false
  await throws(
    () => provision(MASTER, setup, keep, account.fetch),
    'no Object Lock',
  )
  equal(kept, [])
})

test('a key that came out wider than asked is deleted and never kept', async () => {
  let account = b2(), { keep, kept } = keeping()
  let ask = changed(account, 'b2_authorize_account', (body, req) => {
    if (!atob(req.headers.get('authorization')!.slice(6)).startsWith('key-')) {
      return
    }
    body.apiInfo.storageApi.allowed.capabilities.push('deleteFiles')
  })
  await throws(
    () => provision(MASTER, setup, keep, ask),
    'not limited as asked',
  )
  equal([kept, [...account.keys.keys()]], [[], ['master']])
})

test('a key nobody could keep is deleted, or named where it is still live', async () => {
  let account = b2()
  let full = () => Promise.reject(new Error('vault shut'))
  await throws(
    () => provision(MASTER, setup, full, account.fetch),
    'vault shut',
  )
  equal([...account.keys.keys()], ['master'])
  let stuck: typeof fetch = (input, init) =>
    String(input) == `${API}/b2api/v4/b2_delete_key`
      ? Promise.reject(new TypeError('reset'))
      : account.fetch(input, init)
  await throws(() => provision(MASTER, setup, full, stuck), 'still live')
})

test('a setup that stopped before the lock was set makes no key, and finishes when run again', async () => {
  let account = b2(), { keep, kept } = keeping()
  let stops: typeof fetch = (input, init) =>
    String(input).endsWith('b2_update_bucket')
      ? Promise.reject(new TypeError('reset'))
      : account.fetch(input, init)
  await throws(() => provision(MASTER, setup, keep, stops), 'reset')
  equal([account.buckets.length, kept], [1, []])
  await provision(MASTER, setup, keep, account.fetch)
  equal([account.buckets.length, kept.length], [1, 3])
})
