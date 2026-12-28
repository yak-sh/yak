// A Backblaze account in memory: the native calls that set a bucket up, the S3
// API over its versions, and the daily lifecycle run. It checks each S3
// signature and each key's limits, and refuses in the codes the real service
// gave on 2026-12-28 (T-12049). The lifecycle run is from B2's docs.
import { createHash } from 'node:crypto'
import { AwsV4Signer } from 'aws4fetch'
import { system } from '@yaks/fp'
import { digest } from './objects.ts'
import type { B2Key } from './b2.ts'

export let DAY = 86_400_000
export let MASTER: B2Key = { keyId: 'master', applicationKey: 'master-secret' }
export let API = 'https://api004.backblazeb2.com'
export let S3 = 'https://s3.us-west-004.backblazeb2.com'
let REGION = 'us-west-004'

type Held = {
  secret: string
  capabilities: string[]
  bucketIds?: string[]
  namePrefix?: string
}
export type Version = {
  name: string
  id: string
  body: Uint8Array
  at: number
  hiddenAt?: number
  lockedUntil?: number
}
type Rule = Record<string, number | string>
type Bucket = {
  bucketId: string
  bucketName: string
  bucketType: string
  lifecycleRules: Rule[]
  fileLockConfiguration: {
    isClientAuthorizedToRead: boolean
    value: {
      isFileLockEnabled: boolean
      defaultRetention: {
        mode: string | null
        period: { duration: number; unit: string } | null
      }
    }
  }
}
export type Sent = { method: string; url: URL; headers: Headers }

let json = (body: unknown, status = 200) => Response.json(body, { status })
let no = (status: number, code: string) => json({ status, code }, status)
let xml = (status: number, code: string) =>
  new Response(`<Error><Code>${code}</Code><Message>m</Message></Error>`, {
    status,
  })

export let b2 = (start = Date.parse('2026-01-01')) => {
  let now = start, next = 0
  let keys = new Map<string, Held>([[MASTER.keyId, {
    secret: MASTER.applicationKey,
    capabilities: [
      'listBuckets',
      'writeBuckets',
      'readBucketRetentions',
      'writeBucketRetentions',
      'writeKeys',
      'deleteKeys',
      'readFiles',
      'writeFiles',
      'deleteFiles',
    ],
  }]])
  let buckets: Bucket[] = [], versions: Version[] = [], sent: Sent[] = []
  let hide = (name: string) => {
    for (let v of versions) if (v.name == name) v.hiddenAt ??= now
  }

  let authorize = (headers: Headers) => {
    let basic = headers.get('authorization')?.replace(/^Basic /, '') ?? ''
    let [id, secret] = atob(basic).split(':')
    let key = keys.get(id)
    if (key?.secret != secret) return no(401, 'unauthorized')
    return json({
      accountId: 'account',
      authorizationToken: `token:${id}`,
      apiInfo: {
        storageApi: {
          apiUrl: API,
          s3ApiUrl: S3,
          allowed: {
            capabilities: key.capabilities,
            namePrefix: key.namePrefix ?? null,
            buckets: key.bucketIds?.map((id) => ({ id, name: null })) ?? null,
          },
        },
      },
    })
  }

  // deno-lint-ignore no-explicit-any
  let native = (call: string, headers: Headers, body: any) => {
    let id = headers.get('authorization')?.replace(/^token:/, '') ?? ''
    if (!keys.has(id)) return no(401, 'bad_auth_token')
    if (call == 'b2_list_buckets') {
      return json({
        buckets: buckets.filter((b) => b.bucketName == body.bucketName),
      })
    }
    if (call == 'b2_create_bucket') {
      let { accountId: _, fileLockEnabled, ...bucket } = body
      buckets.push({
        bucketId: `bucket-${++next}`,
        ...bucket,
        fileLockConfiguration: {
          isClientAuthorizedToRead: true,
          value: {
            isFileLockEnabled: !!fileLockEnabled,
            defaultRetention: { mode: null, period: null },
          },
        },
      })
      return json(buckets.at(-1))
    }
    if (call == 'b2_update_bucket') {
      let bucket = buckets.find((b) => b.bucketId == body.bucketId)
      let lock = bucket?.fileLockConfiguration.value
      if (!lock?.isFileLockEnabled) return no(400, 'bad_request')
      lock.defaultRetention = body.defaultRetention
      return json(bucket)
    }
    if (call == 'b2_create_key') {
      let applicationKeyId = `key-${++next}`, secret = `secret-${next}`
      let { capabilities, bucketIds, namePrefix } = body
      keys.set(applicationKeyId, {
        secret,
        capabilities,
        bucketIds,
        namePrefix,
      })
      return json({ applicationKeyId, applicationKey: secret })
    }
    if (call == 'b2_delete_key') {
      keys.delete(body.applicationKeyId)
      return json({})
    }
    return no(400, 'bad_request')
  }

  let object = async (
    { method, url, headers }: Sent,
    body: Uint8Array<ArrayBuffer>,
  ) => {
    let given = headers.get('authorization') ?? ''
    let id = given.match(/Credential=([^/]+)/)?.[1] ?? ''
    let key = keys.get(id), hash = headers.get('x-amz-content-sha256') ?? ''
    if (!key || id == MASTER.keyId) return xml(403, 'InvalidAccessKeyId')
    let signed = await new AwsV4Signer({
      method,
      url: url.href,
      headers: {
        'x-amz-content-sha256': hash,
        ...headers.has('content-md5')
          ? { 'content-md5': headers.get('content-md5')! }
          : {},
      },
      accessKeyId: id,
      secretAccessKey: key.secret,
      service: 's3',
      region: REGION,
      datetime: headers.get('x-amz-date') ?? '',
    }).sign()
    if (signed.headers.get('authorization') != given) {
      return xml(403, 'SignatureDoesNotMatch')
    }
    if (hash != await digest(body)) {
      return xml(403, 'SignatureDoesNotMatch')
    }
    let [, at, ...rest] = decodeURIComponent(url.pathname).split('/')
    let name = rest.join('/'), version = url.searchParams.get('versionId')
    let bucket = buckets.find((b) => b.bucketName == at)
    let needs = method == 'GET'
      ? 'readFiles'
      : method == 'DELETE' && version
      ? 'deleteFiles'
      : 'writeFiles'
    if (
      !bucket || !key.capabilities.includes(needs) ||
      !key.bucketIds?.includes(bucket.bucketId) ||
      !name.startsWith(key.namePrefix ?? '')
    ) return xml(403, 'AccessDenied')
    if (method == 'PUT') {
      let { period } = bucket.fileLockConfiguration.value.defaultRetention
      let md5 = headers.get('content-md5')
      if (period && !md5) return xml(400, 'InvalidRequest')
      if (md5 && md5 != createHash('md5').update(body).digest('base64')) {
        return xml(400, 'BadDigest')
      }
      hide(name)
      versions.push({
        name,
        id: `v-${++next}`,
        body,
        at: now,
        lockedUntil: period ? now + period.duration * DAY : undefined,
      })
      return new Response(null, {
        headers: { 'x-amz-version-id': versions.at(-1)!.id },
      })
    }
    if (method == 'DELETE') {
      hide(name)
      return new Response(null, { status: 204 })
    }
    let found = versions.find((v) =>
      v.name == name && (version ? v.id == version : v.hiddenAt == null)
    )
    // A key that can't list files is told a missing name or version is denied.
    if (!found) {
      return !version && versions.some((v) => v.name == name)
        ? xml(404, 'NoSuchKey')
        : xml(403, 'AccessDenied')
    }
    return new Response(new Uint8Array(found.body), {
      headers: {
        'x-amz-version-id': found.id,
        'content-length': String(found.body.length),
      },
    })
  }

  let answer: typeof fetch = async (input, init) => {
    let req = new Request(input, init)
    let url = new URL(req.url)
    let one = { method: req.method, url, headers: req.headers }
    sent.push(one)
    let body = new Uint8Array(await req.arrayBuffer())
    if (url.origin == S3) return object(one, body)
    let call = url.pathname.split('/').at(-1)!
    if (call == 'b2_authorize_account') return authorize(req.headers)
    return native(
      call,
      req.headers,
      JSON.parse(new TextDecoder().decode(body)),
    )
  }

  // One day's lifecycle run, by the rules the bucket was made with.
  let sweep = () => {
    let [rule] = buckets[0].lifecycleRules
    let past = (at: number, days: unknown) => now >= at + Number(days) * DAY
    versions = versions.filter((v) =>
      now < (v.lockedUntil ?? 0) || v.hiddenAt == null ||
      !past(v.hiddenAt, rule.daysFromHidingToDeleting)
    )
    for (let v of versions) {
      if (past(v.at, rule.daysFromUploadingToHiding)) v.hiddenAt ??= now
    }
  }

  return {
    keys,
    buckets,
    sent,
    fetch: answer,
    versions: () => versions,
    clock: {
      now: () => now,
      after: system.after,
      pause: () => Promise.resolve(),
    },
    days(n: number) {
      for (let i = 0; i < n; i++) {
        now += DAY
        sweep()
      }
    },
  }
}
