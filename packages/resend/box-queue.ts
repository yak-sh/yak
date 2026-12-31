import {
  type Bucket,
  BucketUnavailable,
  HEDGE,
  patient,
} from '@yaks/blob/object'
import { type Clock, hedge, sleep, system } from '@yaks/fp'
import {
  type DomainRecord,
  type MailDomain,
  type MailDomains,
  MailPending,
  type MailUses,
  sameUses,
} from '@yaks/host/senders'
import type { Completion, Job, Work } from './box-wire.ts'
import { serves } from './domains.ts'
import type { Retrieved } from './receive.ts'

let prefix = 'platform/resend-box/'
let jobs = prefix + 'jobs/'
let domainKey = (name: string) => prefix + 'domains/' + name
let validId = /^[a-z0-9.%_-]+\/[a-z0-9.%_-]+$/i

type Source = { body: string; url: string; headers: [string, string][] }
type Entry = { job: Job; source?: Source; after?: number }
// `records: null` is a domain removed here. One the provider no longer has is
// forgotten instead, so the next read sets it up again.
type Domain = {
  records: DomainRecord[] | null
  readAt: number
  uses?: MailUses
}
type Arrival = Pick<Request, 'text' | 'headers' | 'url'>
type Page = { jobs: Work[]; cursor?: string }
type Deliver = (incoming: Retrieved, source: Source) => Promise<void>
type Save = (
  name: string,
  domain: MailDomain | null,
  token?: string,
) => Promise<void>
export type Queue = {
  domains: MailDomains
  arrival: (email: string, request: Arrival) => Promise<void>
  /** `needsSender` answers undefined when it cannot tell yet: that job stays
   * queued for a later poll, and the rest of the page is still answered. */
  work: (
    cursor?: string,
    needsSender?: (name: string) => Promise<boolean | undefined>,
    time?: Clock,
  ) => Promise<Page>
  complete: (
    completion: Completion,
    deliver: Deliver,
    save: Save,
  ) => Promise<void>
}

type Pause = (ms: number, signal?: AbortSignal) => Promise<void>

// A read consumes its body inside the retry, since an R2 body can fail after
// GET answered. Poll reads stop sending retries when their answer is due, and
// a listing still unanswered after the bucket's HEDGE is sent again beside
// it: one stalled R2 list outlasted the poll's whole answer (e070ad86).
let patiently = (bucket: Bucket, pause: Pause) => {
  let read = <T>(call: () => Promise<T>, signal?: AbortSignal) =>
    patient(() => {
      signal?.throwIfAborted()
      return call()
    }, (ms) => {
      signal?.throwIfAborted()
      return pause(ms, signal)
    })
  return {
    get: <T>(key: string, signal?: AbortSignal) =>
      read(async (): Promise<T | undefined> => {
        let object = await bucket.get(key)
        if (!object) return
        if (signal?.aborted) {
          await object.body.cancel()
          signal.throwIfAborted()
        }
        return JSON.parse(await new Response(object.body).text()) as T
      }, signal),
    put: (key: string, value: unknown) =>
      patient(
        () => bucket.put(key, new TextEncoder().encode(JSON.stringify(value))),
        pause,
      ),
    has: async (key: string) =>
      (await patient(() => bucket.head(key), pause)) != null,
    list: (
      opts: Parameters<Bucket['list']>[0],
      signal: AbortSignal,
      time: Clock,
    ) => read(() => hedge(() => bucket.list(opts), HEDGE, time), signal),
    delete: (key: string) => patient(() => bucket.delete(key), pause),
  }
}

export class PollUnavailable extends Error {
  constructor() {
    super('Timed out listing the Resend box queue')
  }
}

/** Operations stay in the bucket until the provider and the platform have
 * both accepted them. Domain operations are idempotent by name and delivery
 * is idempotent by Message-ID and recipient in the existing inbox.
 *
 * A setup or a read rejects with `MailPending` until the box has answered,
 * since its caller needs the records. A removal has nothing to answer, so it
 * is done once its job is kept: it replaces the name's waiting work, and a
 * later setup of the name waits for it. */
export let queue = (
  raw: Bucket,
  now: () => number = Date.now,
  pause: Pause = sleep,
): Queue => {
  let bucket = patiently(raw, pause)
  let keyOf = (op: Job['op'], of: string) =>
    jobs + op + '/' + encodeURIComponent(of)
  let enqueue = async (entry: Entry) => {
    let { job } = entry
    let key = keyOf(job.op, 'name' in job ? job.name : job.email)
    if (!await bucket.has(key)) await bucket.put(key, entry)
  }
  // The job kept at `key`, or none while its name's removal goes first.
  let waiting = async (key: string, signal?: AbortSignal) => {
    let entry = await bucket.get<Entry>(key, signal)
    let job = entry?.job
    let held = job && 'name' in job && job.op !== 'remove' &&
      await bucket.has(keyOf('remove', job.name))
    return held ? undefined : entry
  }
  let state = (name: string) => bucket.get<Domain>(domainKey(name))
  let answer = (name: string, records: DomainRecord[], uses?: MailUses) => ({
    name,
    records,
    ...uses ? { uses } : {},
  })
  let domains: MailDomains = {
    serves,
    setup: async (name, uses) => {
      let found = await state(name)
      let key = keyOf('setup', name)
      if (found?.records && sameUses(found.uses, uses)) {
        // Turned back before the box came to it.
        await bucket.delete(key)
        return answer(name, found.records, found.uses)
      }
      // The last uses asked for replace any still waiting.
      let asked = async () => {
        let held = (await bucket.get<Entry>(key))?.job
        return !!held && 'name' in held && sameUses(held.uses, uses)
      }
      if (!await bucket.has(key) || !await asked()) {
        await bucket.put(
          key,
          { job: { op: 'setup', name, ...uses ? { uses } : {} } },
        )
      }
      throw new MailPending(
        'waiting for the box to finish setting up the mail domain',
      )
    },
    read: async (name, uses) => {
      let found = await state(name)
      if (found?.records === null && !await bucket.has(keyOf('setup', name))) {
        return
      }
      if (!found?.records || !sameUses(found.uses, uses)) {
        return await domains.setup(name, uses)
      }
      if (now() - found.readAt > 60_000) {
        await enqueue({ job: { op: 'read', name } })
      }
      return answer(name, found.records, found.uses)
    },
    remove: async (name) => {
      await enqueue({ job: { op: 'remove', name } })
      await bucket.delete(keyOf('setup', name))
      await bucket.delete(keyOf('read', name))
      await bucket.put(
        domainKey(name),
        { records: null, readAt: now() } satisfies Domain,
      )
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
    needsSender?: (name: string) => Promise<boolean | undefined>,
    time: Clock = system,
  ) => {
    // Answer before the front Worker resends an unanswered GET at 5 seconds.
    // The list is needed to know where to resume. Once listed, return what
    // is ready; an unread job stays queued for the next scan from the start.
    let stop = new AbortController(), signal = stop.signal
    let due = Promise.withResolvers<null>()
    let cancel = time.after(3_000, () => due.resolve(null))
    try {
      let page = await Promise.race([
        bucket.list({ prefix: jobs, limit: 16, cursor }, signal, time),
        due.promise,
      ])
      if (!page) throw new PollUnavailable()
      let ready = Array<Work | undefined>(page.objects.length).fill(undefined)
      await Promise.race([
        Promise.all(page.objects.map(async ({ key }, index) => {
          let entry = await waiting(key, signal).catch((error) => {
            if (!(error instanceof BucketUnavailable)) throw error
          })
          if (signal.aborted || !entry || (entry.after ?? 0) > now()) return
          let { job } = entry
          let item: Work = { id: key.slice(jobs.length), job }
          if (needsSender && 'name' in job && job.op !== 'remove') {
            item.sender = await needsSender(job.name)
            if (item.sender === undefined) return
          }
          if (!signal.aborted) ready[index] = item
        })),
        due.promise,
      ])
      return {
        jobs: ready.filter((item): item is Work => item !== undefined),
        cursor: page.truncated ? page.cursor : undefined,
      }
    } finally {
      cancel()
      stop.abort()
    }
  }

  let complete = async (
    { id, result }: Completion,
    deliver: Deliver,
    save: Save,
  ) => {
    if (!validId.test(id)) throw new Error('Invalid Resend box job id')
    let key = jobs + id
    let entry = await waiting(key)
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
      // Its uses changed while the box was at work: the job still waits.
      if (
        job.op === 'setup' && result.domain &&
        !sameUses(result.domain.uses, job.uses)
      ) return
      if (job.op !== 'read' || (await state(job.name))?.records !== null) {
        let records = result.domain?.records ?? null
        await save(job.name, result.domain, result.token)
        if (!records && job.op === 'read') {
          await bucket.delete(domainKey(job.name))
        } else {
          await bucket.put(
            domainKey(job.name),
            {
              records,
              readAt: now(),
              ...result.domain?.uses ? { uses: result.domain.uses } : {},
            } satisfies Domain,
          )
        }
        if (records?.some((r) => !r.arrived)) {
          await bucket.put(
            keyOf('read', job.name),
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
