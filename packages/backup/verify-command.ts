// Read-only backup verification on an owner's machine. This command never
// writes Cloudflare state or emits plaintext from a backup.
import { github } from './github.ts'
import { recover } from './recovery.ts'
import { type S3, s3 } from './s3.ts'
import type { Inventory } from './types.ts'

export type VerifyHost = {
  hidden(label: string): Promise<string>
  fetch?: typeof fetch
  now?: () => number
}

/** The arguments contain no credentials. Nights must be independently
 * anchored in the named repository; order them newest first. */
export let verifyNight = async (
  endpoint: string,
  bucket: string,
  prefix: string,
  repository: string,
  branch: string,
  nights: string[],
  host: VerifyHost,
): Promise<{ inventory: Inventory; skipped: number }> => {
  let region = /^https:\/\/s3\.([a-z]+-[a-z]+-\d+)\.backblazeb2\.com$/.exec(
    endpoint,
  )?.[1]
  if (
    !region || !/^[a-zA-Z0-9-]+$/.test(bucket) ||
    !/^(?:[a-zA-Z0-9_-]+\/)+$/.test(prefix) || !nights.length ||
    nights.some((n) => !/^\d{4}-\d\d-\d\d$/.test(n))
  ) {
    throw new Error(
      'provide the Backblaze origin, bucket, prefix and UTC backup dates',
    )
  }
  let identity = await host.hidden('age identity')
  let accessKeyId = await host.hidden('Backblaze read-only key ID')
  let secretAccessKey = await host.hidden('Backblaze read-only application key')
  let token = await host.hidden('GitHub Contents read-only token')
  if (![identity, accessKeyId, secretAccessKey, token].every(Boolean)) {
    throw new Error('each recovery credential is required')
  }
  let witness = github({ repository, branch }, {
    key: () => token,
    fetch: host.fetch,
  })
  let read = (under: string) => {
    let at: S3 = {
      endpoint,
      bucket,
      region,
      prefix: `${prefix}${under}/`,
      lockDays: 25,
    }
    return {
      get: s3(at, {
        key: () => ({ accessKeyId, secretAccessKey }),
        fetch: host.fetch,
      }).get,
    }
  }
  let skipped = 0, candidates = []
  for (let night of nights) {
    let anchor = witness.anchor(night)
    let root = await anchor.read()
    if (root) candidates.push({ root, anchor })
    else skipped++
  }
  let result = await recover(
    {
      candidates,
      source: 'yaks.app',
      compatibility: 'yaks.app-1',
      destination: read('nights'),
      evidence: { destination: read('erasures'), witness: witness.exclusions },
      now: host.now,
    },
    identity,
    () =>
      Promise.resolve({
        async stage({ entries }) {
          for await (let entry of entries) {
            await entry.body.pipeTo(new WritableStream())
          }
        },
        discard: () => Promise.resolve(),
      }),
    () => skipped++,
  )
  return { inventory: result.inventory, skipped }
}
