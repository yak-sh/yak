// A backup destination over any S3-compatible store: the service is data, and
// AWS Signature Version 4 is aws4fetch's.
//
// A lost upload is never sent again under its own name. The first may still
// commit, and a later version hides an earlier one, which starts the bucket's
// deletion of the version that was recorded. So `put` sends once and throws
// `CallFailed` where it can't tell, and the writer (./objects.ts) uploads
// again under a new name.
import { AwsV4Signer } from 'aws4fetch'
import { type Clock, system } from '@yaks/fp'
import { NotAccepted, type Observe } from '@yaks/outside'
import { backoff, http } from '@yaks/outside/http'
import { CIPHERTEXT_BYTES, digest } from './objects.ts'
import { collect } from './streams.ts'
import type { Destination } from './types.ts'

/** How long the bucket keeps every version, as its lifecycle rule says: hidden
 * this many days after upload, and deleted this many days after it is hidden. */
export type Retention = { hideAfterDays: number; deleteAfterDays: number }

/** An S3-compatible bucket, as data. */
export type S3 = {
  /** the service's https origin, `https://s3.us-west-004.backblazeb2.com` */
  endpoint: string
  region: string
  bucket: string
  /** put before every name, `yaks/`; a key can be limited to it */
  prefix: string
  retention: Retention
}

/** A key pair for the S3 API. */
export type S3Key = { accessKeyId: string; secretAccessKey: string }

/** What the destination needs of its host. `key` is asked for at each
 * request, so a rotated key is used at once. */
export type S3Host = {
  key(): S3Key | Promise<S3Key>
  fetch?: typeof fetch
  clock?: Clock
  observe?: Observe
}

export let DAY = 86_400_000
let TIMEOUT = 120_000
let ERROR_BYTES = 64 * 1024

/** How long a version no newer one hides is kept, in milliseconds.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { keeps } from '@yaks/backup/s3'
 * equal(keeps({ hideAfterDays: 18, deleteAfterDays: 7 }), 25 * 86_400_000)
 * ```
 */
export let keeps = (r: Retention): number =>
  (r.hideAfterDays + r.deleteAfterDays) * DAY

let checked = (s3: S3): S3 => {
  let { protocol, origin } = new URL(s3.endpoint)
  if (protocol != 'https:' || origin != s3.endpoint) {
    throw new Error('an S3 endpoint is an https origin')
  }
  let days = Object.values(s3.retention)
  if (!days.every((d) => Number.isInteger(d) && d > 0)) {
    throw new Error('S3 retention is whole days')
  }
  return s3
}

// Why the service refused, in its own code alone: the rest of the body can
// repeat the request.
let refusal = async (doing: string, res: Response): Promise<Error> => {
  let body = res.body
    ? await collect(res.body, ERROR_BYTES).catch(() => undefined)
    : undefined
  let code = new TextDecoder().decode(body).match(/<Code>(\w+)<\/Code>/)?.[1]
  return new Error(
    `S3 refused to ${doing}: ${res.status}${code ? ` ${code}` : ''}`,
  )
}

/** The bucket as a backup {@link Destination}. */
export let s3 = (at: S3, host: S3Host): Destination => {
  let { endpoint, region, bucket, prefix, retention } = checked(at)
  let clock = host.clock ?? system
  let ask = host.fetch ?? fetch
  let path = (name: string) =>
    [bucket, ...`${prefix}${name}`.split('/')].map(encodeURIComponent).join('/')

  let send = async (
    signal: AbortSignal,
    method: string,
    url: URL,
    body?: Uint8Array<ArrayBuffer>,
  ): Promise<Response> => {
    let signed = await new AwsV4Signer({
      ...await host.key(),
      service: 's3',
      region,
      method,
      url: url.href,
      body,
      // The service hashes what arrives and refuses a body that differs.
      headers: {
        'x-amz-content-sha256': await digest(body ?? new Uint8Array()),
      },
      datetime: new Date(clock.now()).toISOString()
        .replace(/[:-]|\.\d{3}/g, ''),
    }).sign()
    return ask(signed.url, {
      method,
      headers: signed.headers,
      body,
      redirect: 'manual',
      signal,
    })
  }
  let options = { clock, observe: host.observe }
  let operation = {
    service: new URL(endpoint).host,
    attemptTimeout: TIMEOUT,
  }

  return {
    async put(name, ciphertext, expiresAt) {
      let until = Date.parse(expiresAt)
      if (!(until <= clock.now() + keeps(retention))) {
        throw new Error(
          `the bucket keeps a version ${
            keeps(retention) / DAY
          } days, not until ${expiresAt}`,
        )
      }
      if (ciphertext.length > CIPHERTEXT_BYTES) {
        throw new Error('backup part exceeds ciphertext limit')
      }
      let body = new Uint8Array(ciphertext)
      let res = await http(
        { ...operation, name: 'backup write', replay: { kind: 'never' } },
        async (signal) => {
          let res = await send(
            signal,
            'PUT',
            new URL(path(name), endpoint),
            body,
          )
          if (res.status != 408) return res
          await res.body?.cancel()
          throw new Error('HTTP 408')
        },
        options,
      )
      if (res.status != 200) throw await refusal('write', res)
      await res.body?.cancel()
      let version = res.headers.get('x-amz-version-id')
      if (!version || version == 'null') {
        throw new Error('S3 named no version: the bucket is not versioned')
      }
      return version
    },

    async get(name, version) {
      if (!version) throw new Error('a backup read names its exact version')
      let url = new URL(path(name), endpoint)
      url.searchParams.set('versionId', version)
      let bytes: Uint8Array = new Uint8Array()
      let res = await http(
        {
          ...operation,
          name: 'backup read',
          replay: { kind: 'read' },
          ...backoff([1_000, 4_000]),
        },
        async (signal) => {
          let res = await send(signal, 'GET', url)
          if (res.status != 200) return res
          if (res.headers.get('x-amz-version-id') != version) {
            await res.body?.cancel()
            throw new NotAccepted(
              new Error('S3 answered another version than the one asked for'),
            )
          }
          // Read here, so a body cut short is asked for again.
          if (res.body) {
            bytes = await collect(
              res.body,
              CIPHERTEXT_BYTES,
              () =>
                new NotAccepted(
                  new Error('backup part exceeds ciphertext limit'),
                ),
            )
          }
          let length = res.headers.get('content-length')
          if (length != null && Number(length) != bytes.length) {
            throw new Error('S3 answered a truncated body')
          }
          return res
        },
        options,
      ).catch((e) => {
        throw e instanceof NotAccepted ? e.raw : e
      })
      if (res.status != 200) throw await refusal('read', res)
      return bytes
    },
  }
}
