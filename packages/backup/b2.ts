// Setting up a Backblaze B2 bucket for backups, over B2's native API: a
// private bucket that locks every new version for a time and whose one lifecycle
// rule then expires it, and a key for each job. It takes a key that can make buckets and keys, so it runs on an
// owner's machine and never in the process that writes backups.
//
// B2 answers with the hosts to call next, and the account's token goes to
// them, so each is checked before anything is sent there and no redirect is
// followed.
import type { S3, S3Key } from './s3.ts'

/** A pair as Backblaze gives it: `keyID` and `applicationKey`. */
export type B2Key = { keyId: string; applicationKey: string }

/** What a key may do: add versions, or read them. */
export type Work = 'write' | 'read'

/** A key to make: its name, its work, and the prefix it is held to. */
export type Job = { name: string; work: Work; prefix: string }

/** How long the bucket keeps every version. The lock holds it `lockDays` from
 * its upload, whatever is done to its name. The lifecycle rule hides it
 * `hideAfterDays` after upload and deletes it `deleteAfterDays` after it was
 * hidden, or once its lock ends if that is later. */
export type Retention = {
  lockDays: number
  hideAfterDays: number
  deleteAfterDays: number
}

export type Setup = {
  bucket: string
  retention: Retention
  jobs: Job[]
}

/** Where a new key is kept, the one time B2 shows it, with the bucket as
 * `s3` (./s3.ts) takes it. */
export type Keep = (job: Job, key: S3Key, at: S3) => Promise<void>

type Allowed = {
  buckets?: { id: string; name: string | null }[] | null
  capabilities: string[]
  namePrefix?: string | null
}
export type Account = {
  id: string
  token: string
  api: string
  s3: string
  region: string
  allowed: Allowed
}
type Rule = Record<string, unknown>
type Bucket = {
  bucketId: string
  bucketName: string
  bucketType: string
  lifecycleRules?: Rule[]
  fileLockConfiguration?: {
    value?: {
      isFileLockEnabled?: boolean
      defaultRetention?: { mode: string | null; period?: unknown } | null
    } | null
  }
}

let AUTHORIZE = 'https://api.backblazeb2.com/b2api/v4/b2_authorize_account'
let API = /^https:\/\/api\d+\.backblazeb2\.com$/
let S3_HOST = /^https:\/\/s3\.([a-z]+-[a-z]+-\d+)\.backblazeb2\.com$/
let NEEDS = [
  'listBuckets',
  'writeBuckets',
  'readBucketRetentions',
  'writeBucketRetentions',
  'writeKeys',
  'deleteKeys',
]
let CAN: Record<Work, string[]> = {
  write: ['writeFiles'],
  read: ['readFiles'],
}

let answer = async <T>(doing: string, res: Response): Promise<T> => {
  let body = await res.json().catch(() => undefined)
  if (res.status == 200 && body) return body as T
  let code = /^\w+$/.test(body?.code ?? '') ? ` ${body.code}` : ''
  throw new Error(`Backblaze refused to ${doing}: ${res.status}${code}`)
}

/** Sign in with a key, and check the hosts B2 says to call next. */
export let authorize = async (
  key: B2Key,
  ask: typeof fetch = fetch,
): Promise<Account> => {
  let said = await answer<{
    accountId?: string
    authorizationToken?: string
    apiInfo?: {
      storageApi?: { apiUrl?: string; s3ApiUrl?: string; allowed?: Allowed }
    }
  }>(
    'sign in',
    await ask(AUTHORIZE, {
      headers: {
        authorization: `Basic ${btoa(`${key.keyId}:${key.applicationKey}`)}`,
      },
      redirect: 'manual',
    }),
  )
  let { apiUrl = '', s3ApiUrl = '', allowed } = said.apiInfo?.storageApi ?? {}
  let region = s3ApiUrl.match(S3_HOST)?.[1]
  if (!API.test(apiUrl) || !region) {
    throw new Error('Backblaze named a host that is not its own')
  }
  if (
    !said.accountId || !said.authorizationToken ||
    !Array.isArray(allowed?.capabilities)
  ) {
    throw new Error('Backblaze did not say what the key may do')
  }
  return {
    id: said.accountId,
    token: said.authorizationToken,
    api: apiUrl,
    s3: s3ApiUrl,
    region,
    allowed,
  }
}

/** The one rule: every version, the newest included, is hidden and then
 * deleted, and an unfinished upload is cancelled after a day. */
export let ruleOf = (r: Retention): Rule => ({
  fileNamePrefix: '',
  daysFromUploadingToHiding: r.hideAfterDays,
  daysFromHidingToDeleting: r.deleteAfterDays,
  daysFromStartingToCancelingUnfinishedLargeFiles: 1,
})

/** Every new version locked, in governance mode: only a key allowed to bypass
 * it, which no job's key is, can end a lock early. */
export let lockOf = (r: Retention): {
  mode: string
  period: { duration: number; unit: string }
} => ({
  mode: 'governance',
  period: { duration: r.lockDays, unit: 'days' },
})

let sorted = (o: unknown) =>
  JSON.stringify(
    Object.entries(o ?? {}).filter(([, v]) => v != null).sort(),
  )

// Private, expiring by our rule alone, and able to lock: all of a bucket but
// its default lock, which is set in a call of its own.
let sound = (bucket: Bucket, r: Retention): Bucket => {
  let rules = bucket.lifecycleRules ?? []
  let refuse = (why: string) => {
    throw new Error(`the bucket ${bucket.bucketName} ${why}`)
  }
  if (bucket.bucketType != 'allPrivate') refuse('is not private')
  if (rules.length != 1 || sorted(rules[0]) != sorted(ruleOf(r))) {
    refuse('has other lifecycle rules')
  }
  if (!bucket.fileLockConfiguration?.value?.isFileLockEnabled) {
    refuse('has no Object Lock')
  }
  return bucket
}

let locks = (bucket: Bucket, r: Retention): boolean => {
  let is = bucket.fileLockConfiguration?.value?.defaultRetention
  let want = lockOf(r)
  return is?.mode == want.mode && sorted(is.period) == sorted(want.period)
}

let planned = ({ jobs, retention }: Setup): void => {
  if (!Object.values(retention).every((d) => Number.isInteger(d) && d > 0)) {
    throw new Error('retention is whole days')
  }
  for (let { name, prefix } of jobs) {
    if (!/^[\w.-]+\/$/.test(prefix)) {
      throw new Error(`${name} needs a prefix that is one folder, like yaks/`)
    }
    if (!/^[A-Za-z0-9-]{1,100}$/.test(name)) {
      throw new Error('a key name is letters, digits and hyphens')
    }
  }
}

let limited = (a: Account, job: Job, bucket: Bucket, main: Account): void => {
  let { buckets, capabilities, namePrefix } = a.allowed
  if (
    a.id != main.id || a.s3 != main.s3 ||
    buckets?.length != 1 || buckets[0].id != bucket.bucketId ||
    namePrefix != job.prefix ||
    capabilities.toSorted().join() != CAN[job.work].join()
  ) {
    throw new Error(`the key ${job.name} is not limited as asked`)
  }
}

/** Make the bucket, or check the one there, then make each job's key, sign in
 * with it to see it is limited as asked, and hand it to `keep`. A key that is
 * not kept is deleted. Running it again makes new keys and leaves the old. An
 * existing bucket set up otherwise is refused; one with no default lock yet is
 * given it. */
export let provision = async (
  key: B2Key,
  setup: Setup,
  keep: Keep,
  ask: typeof fetch = fetch,
): Promise<S3> => {
  planned(setup)
  let main = await authorize(key, ask)
  let { allowed } = main
  let missing = NEEDS.filter((c) => !allowed.capabilities.includes(c))
  if (missing.length) {
    throw new Error(`the setup key lacks ${missing.join(', ')}`)
  }
  if (allowed.buckets?.length || allowed.namePrefix) {
    throw new Error('the setup key is limited to a bucket or a prefix')
  }
  let post = async <T>(name: string, body: Record<string, unknown>) =>
    answer<T>(
      name,
      await ask(`${main.api}/b2api/v4/${name}`, {
        method: 'POST',
        headers: {
          authorization: main.token,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        redirect: 'manual',
      }),
    )
  let found = await post<{ buckets: Bucket[] }>('b2_list_buckets', {
    accountId: main.id,
    bucketName: setup.bucket,
  })
  let bucket = sound(
    found.buckets.find((b) => b.bucketName == setup.bucket) ??
      await post<Bucket>('b2_create_bucket', {
        accountId: main.id,
        bucketName: setup.bucket,
        bucketType: 'allPrivate',
        lifecycleRules: [ruleOf(setup.retention)],
        fileLockEnabled: true,
      }),
    setup.retention,
  )
  // None yet is a bucket just made, or one whose setup stopped here.
  if (!bucket.fileLockConfiguration?.value?.defaultRetention?.mode) {
    bucket = sound(
      await post<Bucket>('b2_update_bucket', {
        accountId: main.id,
        bucketId: bucket.bucketId,
        defaultRetention: lockOf(setup.retention),
      }),
      setup.retention,
    )
  }
  if (!locks(bucket, setup.retention)) {
    throw new Error(`the bucket ${setup.bucket} locks its files otherwise`)
  }
  let at = (prefix: string): S3 => ({
    endpoint: main.s3,
    region: main.region,
    bucket: setup.bucket,
    prefix,
    lockDays: setup.retention.lockDays,
  })
  for (let job of setup.jobs) {
    let made = await post<{ applicationKeyId: string; applicationKey: string }>(
      'b2_create_key',
      {
        accountId: main.id,
        capabilities: CAN[job.work],
        keyName: job.name,
        bucketIds: [bucket.bucketId],
        namePrefix: job.prefix,
      },
    )
    let { applicationKeyId: keyId, applicationKey } = made
    try {
      limited(
        await authorize({ keyId, applicationKey }, ask),
        job,
        bucket,
        main,
      )
      await keep(
        job,
        { accessKeyId: keyId, secretAccessKey: applicationKey },
        at(job.prefix),
      )
    } catch (e) {
      try {
        await post('b2_delete_key', { applicationKeyId: keyId })
      } catch (left) {
        throw new AggregateError(
          [e, left],
          `the key ${job.name} (${keyId}) was not kept, and is still live`,
        )
      }
      throw e
    }
  }
  return at('')
}
