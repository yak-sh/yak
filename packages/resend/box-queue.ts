import { type Bucket, patient } from '@yaks/blob/object'
import { sleep } from '@yaks/fp'
import type { DomainRecord, MailDomains } from '@yaks/host/senders'
import type { Completion, Job, Work } from './box-wire.ts'
import type { Retrieved } from './receive.ts'

let prefix = 'platform/resend-box/'
let jobs = prefix + 'jobs/'
let domainKey = (name: string) => prefix + 'domains/' + name
let validId = /^[a-z0-9.%_-]+\/[a-z0-9.%_-]+$/i

type Source = { body: string; url: string; headers: [string, string][] }
type Entry = { job: Job; source?: Source; after?: number }
type Domain = { records: DomainRecord[] | null; readAt: number }
type Arrival = Pick<Request, 'text' | 'headers' | 'url'>
type Page = { jobs: Work[]; cursor?: string }
type Deliver = (incoming: Retrieved, source: Source) => Promise<void>
type Save = (
  name: string,
  records: DomainRecord[] | null,
  token?: string,
) => Promise<void>
export type Queue = {
  domains: MailDomains
  arrival: (email: string, request: Arrival) => Promise<void>
  work: (
    cursor?: string,
    needsSender?: (name: string) => Promise<boolean>,
  ) => Promise<Page>
  complete: (
    completion: Completion,
    deliver: Deliver,
    save: Save,
  ) => Promise<void>
}

type Pause = (ms: number) => Promise<void>

// R2 answers some calls with a passing internal error (10001); every call
// here goes through `patient`, so one such answer is a short wait, not a
// failed completion. A read consumes its body inside the retry, since an R2
// body can fail after GET answered.
let patiently = (bucket: Bucket, pause: Pause) => ({
  get: <T>(key: string) =>
    patient(async (): Promise<T | undefined> => {
      let object = await bucket.get(key)
      return object
        ? JSON.parse(await new Response(object.body).text()) as T
        : undefined
    }, pause),
  put: (key: string, value: unknown) =>
    patient(
      () => bucket.put(key, new TextEncoder().encode(JSON.stringify(value))),
      pause,
    ),
  has: async (key: string) =>
    (await patient(() => bucket.head(key), pause)) != null,
  list: (opts: Parameters<Bucket['list']>[0]) =>
    patient(() => bucket.list(opts), pause),
  delete: (key: string) => patient(() => bucket.delete(key), pause),
})

export class MailPending extends Error {
  constructor() {
    super('waiting for the box to finish setting up the mail domain')
  }
}

/** Operations stay in the bucket until the provider and the platform have
 * both accepted them. Domain operations are idempotent by name and delivery
 * is idempotent by Message-ID and recipient in the existing inbox. */
export let queue = (
  raw: Bucket,
  now: () => number = Date.now,
  pause: Pause = sleep,
): Queue => {
  let bucket = patiently(raw, pause)
  let enqueue = async (entry: Entry) => {
    let { job } = entry
    let id = job.op + '/' +
      encodeURIComponent('name' in job ? job.name : job.email)
    if (!await bucket.has(jobs + id)) await bucket.put(jobs + id, entry)
  }
  let state = (name: string) => bucket.get<Domain>(domainKey(name))
  let domains: MailDomains = {
    setup: async (name) => {
      let found = await state(name)
      if (found?.records) return { name, records: found.records }
      await enqueue({ job: { op: 'setup', name } })
      throw new MailPending()
    },
    read: async (name) => {
      let found = await state(name)
      if (!found?.records) return await domains.setup(name)
      if (now() - found.readAt > 60_000) {
        await enqueue({ job: { op: 'read', name } })
      }
      return { name, records: found.records }
    },
    remove: async (name) => {
      let found = await state(name)
      if (found?.records === null) return
      await enqueue({ job: { op: 'remove', name } })
      throw new MailPending()
    },
  }

  let arrival = async (email: string, request: Arrival) => {
    let source = {
      body: await request.text(),
      url: request.url,
      headers: [...request.headers],
    }
    await enqueue({ job: { op: 'receive', email }, source })
  }

  let work = async (
    cursor?: string,
    needsSender?: (name: string) => Promise<boolean>,
  ) => {
    let page = await bucket.list({ prefix: jobs, limit: 16, cursor })
    let pending = await Promise.all(page.objects.map(async ({ key }) => {
      let entry = await bucket.get<Entry>(key)
      if (!entry || (entry.after ?? 0) > now()) return
      let { job } = entry
      return {
        id: key.slice(jobs.length),
        job,
        ...needsSender && 'name' in job && job.op !== 'remove'
          ? { sender: await needsSender(job.name) }
          : {},
      }
    }))
    return {
      jobs: pending.filter((item): item is Work => !!item),
      cursor: page.truncated ? page.cursor : undefined,
    }
  }

  let complete = async (
    { id, result }: Completion,
    deliver: Deliver,
    save: Save,
  ) => {
    if (!validId.test(id)) throw new Error('Invalid Resend box job id')
    let key = jobs + id
    let entry = await bucket.get<Entry>(key)
    if (!entry) return
    let { job } = entry
    if (job.op === 'receive') {
      if (!entry.source || !('incoming' in result)) {
        throw new Error('Expected received mail')
      }
      await deliver(result.incoming, entry.source)
    } else {
      if (
        !('domain' in result) ||
        (result.domain && result.domain.name !== job.name)
      ) {
        throw new Error('Resend box returned the wrong domain')
      }
      if (job.op !== 'read' || (await state(job.name))?.records !== null) {
        let records = result.domain?.records ?? null
        await save(job.name, records, result.token)
        await bucket.put(
          domainKey(job.name),
          {
            records,
            readAt: now(),
          } satisfies Domain,
        )
        if (records?.some((r) => !r.arrived)) {
          await bucket.put(
            jobs + 'read/' + encodeURIComponent(job.name),
            {
              job: { op: 'read', name: job.name },
              after: now() + 60_000,
            } satisfies Entry,
          )
          if (job.op === 'read') return
        }
      }
    }
    await bucket.delete(key)
  }

  return { domains, arrival, work, complete }
}
