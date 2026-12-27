// The authority answers each read with its revision. A serving copy may
// substitute an answer during a stall, under the caller's freshness policy.
import { FILED } from '@yaks/api/refuse'
import { UNRECONCILED } from './rewind.ts'
import { type Clock, sleep, system, within } from '@yaks/fp'
import { mask } from '@yaks/query/core'
import type { Filled, ServingCopyDoor } from './directory-copies.ts'
import type { DirectoryIO } from './directory-io.ts'
import { EPOCH, type Fetcher } from '@yaks/api/read-batches'
import {
  FENCE_WAIT,
  LOOK,
  MEND,
  MEND_PATH,
  STALL,
} from './directory-protocol.ts'
import { PAUSED } from './serving-copy.ts'

export type ServingDirectoryOptions = {
  copy?: ServingCopyDoor
  time?: Clock
  public?: boolean
  /** A read that steers a write may fall back to an unfenced revision only. */
  currentFallback?: boolean
  used?: () => void
  copyFirst?: boolean
}

export type DirectoryReads = {
  servingDirectory(
    via: Fetcher,
    options?: ServingDirectoryOptions,
  ): Fetcher & { stale?: boolean }
  publicDirectory(
    via: Fetcher,
    copy: ServingCopyDoor | undefined,
    time?: Clock,
    used?: () => void,
  ): Fetcher & { stale?: boolean }
  signedDirectory(
    via: Fetcher,
    copy: ServingCopyDoor | undefined,
    time?: Clock,
    copyFirst?: boolean,
    kept?: boolean,
    used?: () => void,
  ): Fetcher & { stale?: boolean }
}

export let directoryReads = (
  { apart, background, defect, spanned, waiting, turn }: Pick<
    DirectoryIO,
    'apart' | 'background' | 'defect' | 'spanned' | 'waiting' | 'turn'
  >,
  gathered: (via: Fetcher) => Fetcher,
): DirectoryReads => {
  /** The transport every directory client uses. Revisions travel with direct
   * reads too, including hosts without a serving-copy binding. */
  let servingDirectory = (
    via: Fetcher,
    options: ServingDirectoryOptions = {},
  ): Fetcher & { stale?: boolean } => {
    let direct: Fetcher = {
      fetch: (req) => {
        if (req.method != 'GET') return via.fetch(req)
        let headers = new Headers(req.headers)
        headers.set(EPOCH, '1')
        return via.fetch(new Request(req, { headers }))
      },
    }
    if (!options.copy) return gathered(direct)
    if (options.currentFallback) {
      let copy = options.copy
      return publicDirectory(
        direct,
        {
          ...copy,
          // A read that steers a write never stands on a kept answer.
          kept: undefined,
          read: async (key) => {
            let answer = await copy.read?.(key)
            return answer && await copy.current?.(answer.revision)
              ? answer
              : null
          },
        },
        options.time,
        options.used,
      )
    }
    if (options.copyFirst) {
      return signedDirectory(
        direct,
        options.copy,
        options.time,
        true,
        options.public,
        options.used,
      )
    }
    return options.public
      ? publicDirectory(direct, options.copy, options.time, options.used)
      : signedDirectory(direct, options.copy, options.time)
  }

  /** The directory's successful answers and refusals stand. A kept answer can
   * stand in for a stall or when the directory fails to answer. */
  let publicDirectory = (
    via: Fetcher,
    copy: ServingCopyDoor | undefined,
    time: Clock = system,
    used: () => void = () => {},
  ): Fetcher & { stale?: boolean } => {
    if (!copy) return via
    let reads = gathered(via)
    let late = false
    let door: Fetcher & { stale?: boolean } = {
      fetch: (req) => {
        if (req.method != 'GET') return via.fetch(req)
        let key = new URL(req.url).searchParams.get('q') ?? ''
        let headers = new Headers(req.headers)
        headers.set(EPOCH, '1')
        let direct = reads.fetch(new Request(req, { headers }))
        return new Promise<Response>((resolve, reject) => {
          type Kept = { body: string; revision?: number }
          let settled = false
          let cancel = () => {}
          let looking: Promise<Kept | null> | undefined
          let began = time.now()
          let held = () =>
            Promise.resolve().then(() =>
              copy.read
                ? copy.read(key)
                : copy.get(key).then((body) => body == null ? null : { body })
            ).catch(() => null)
          // A directory that has answered nobody for PAUSED is one the runtime
          // stopped running (serving-copy.ts), and a cold or fenced copy then
          // answers with the last row it took for the key.
          let kept = () =>
            copy.kept && time.now() - began >= PAUSED
              ? Promise.resolve().then(() => copy.kept!(key)).catch(() => null)
              : null
          let look = () =>
            looking ??= held().then(async (answer) => answer ?? await kept())
              .finally(() => looking = undefined)
          let stand = (answer: Kept | null) => {
            if (settled || !answer || req.signal.aborted) return false
            settled = true
            cancel()
            door.stale = true
            used()
            resolve(
              new Response(answer.body, {
                headers: answer.revision == null
                  ? {}
                  : { [EPOCH]: String(answer.revision) },
              }),
            )
            return true
          }
          // A failure can arrive before the first scheduled look. Check once,
          // within the head start, before handing that failure to the caller.
          let recover = async () => {
            if (settled || req.signal.aborted) return
            late = true
            stand(await within(look(), STALL, time))
          }
          let ask = (after: number) => {
            cancel = time.after(after, () => {
              if (settled || req.signal.aborted) return
              late = true
              void look().then((answer) => {
                if (!stand(answer) && !settled && !req.signal.aborted) ask(LOOK)
              })
            })
          }
          ask(late ? 0 : STALL)
          void direct.then(async (answer) => {
            cancel()
            if (answer.status >= 500) {
              await recover()
              if (settled && !answer.headers.has(FILED)) {
                defect(
                  Error(`The public directory answered ${answer.status}`),
                  {
                    request: 'public directory read',
                  },
                  { level: 'warning' },
                )
              }
            }
            let stood = settled
            if (!stood) {
              settled = true
              cancel()
              resolve(answer)
            }
            let epoch = answer.headers.get(EPOCH)
            if (answer.ok && epoch != null && /^\d+$/.test(epoch)) {
              background(
                apart(() =>
                  answer.clone().text().then((body) =>
                    copy.put(Number(epoch), key, body)
                  )
                ).then(() => {}, () => {}),
              )
            }
            if (stood) {
              void answer.body?.cancel().catch(() => {})
            }
          }, async (e) => {
            cancel()
            await recover()
            if (!settled) {
              settled = true
              cancel()
              reject(e)
            } else if (!req.signal.aborted) {
              defect(e, { request: 'public directory read' }, {
                level: 'warning',
              })
            }
          })
        })
      },
    }
    return door
  }

  /** A request-scoped view of the directory that a stall cannot hang. The
   * directory's own answer stands, and is copied behind it. A copied body is
   * data, not authority: it answers only when the directory has not within the
   * deadline, and only while the copy holds its revision current, unfenced. Never
   * share this door across requests.
   *
   * A read that names nobody (`kept`) also stands, as `publicDirectory` does, on
   * the copy's kept row for its key once the directory has answered nobody for
   * PAUSED: the runtime stopped running it, and a fenced or cold copy holds
   * nothing current to answer with (serving-copy.ts). Such an answer is stale,
   * and says so (`stale`, `used`). */
  let signedDirectory = (
    via: Fetcher,
    copy: ServingCopyDoor | undefined,
    time: Clock = system,
    copyFirst = false,
    kept = false,
    used: () => void = () => {},
  ): Fetcher & { stale?: boolean } => {
    if (!copy) return via
    let reads = gathered(via)
    let late = false
    // What the last look saw is what the request is told, and what its report
    // says: a give-up that names no cause cannot be fixed.
    let unavailable = (why: string) =>
      new Response(`Serving authority unavailable: ${why}`, { status: 503 })
    let accept = async (revision: number, body: string) =>
      await current(copy, revision) === true
        ? new Response(body, { headers: { [EPOCH]: String(revision) } })
        : null
    // The copy takes a body of its own revision and no other, and a body of
    // its committed revision lowers a fence whose finish was lost. One it
    // refuses while still fenced at that revision is a fence no write may hold
    // any more, so the directory is asked to mend it.
    let filling: { answer: Filled; said: (kept: boolean) => void }[] = []
    let published = (answer: Filled) =>
      new Promise<boolean>((said, fail) => {
        if (!copy.publishes) {
          return void (copy.publish?.(...answer) ?? Promise.resolve(true))
            .then(said, fail)
        }
        if (!filling.length) {
          void turn().then(() => {
            let held = filling.splice(0)
            void copy.publishes!(held.map((h) => h.answer)).then(
              (kept) => held.forEach((h, n) => h.said(kept[n])),
              // A copy that cannot take them is filled by the next reads.
              () => held.forEach((h) => h.said(true)),
            )
          })
        }
        filling.push({ answer, said })
      })
    let fill = async (
      req: Request,
      revision: number,
      key: string,
      body: string,
    ) => {
      if (await published([revision, key, body])) return
      if (await current(copy, revision) === true) return
      let repair = await via.fetch(
        new Request(new URL(MEND_PATH, req.url), {
          method: 'POST',
        }),
      )
      await repair.body?.cancel()
      if (repair.status == 404) {
        // An older directory can still mend behind its query door.
        let headers = new Headers(req.headers)
        headers.set(EPOCH, '1')
        headers.set(MEND, '1')
        await (await via.fetch(new Request(req, { headers }))).body?.cancel()
      }
      // A copy the directory mended takes the body it refused.
      await published([revision, key, body])
    }
    let door: Fetcher & { stale?: boolean } = {
      fetch: async (req) => {
        if (req.method !== 'GET') return via.fetch(req)
        let { signal } = req
        signal.throwIfAborted()
        let key = new URL(req.url).searchParams.get('q') ?? ''
        let began = time.now()
        // A copy read observes its revision and fence together. Many blobs
        // share the same routing row and need the directory on a miss.
        if (copyFirst && copy.read) {
          let answer = await within(copy.read(key), STALL, time).catch(() =>
            null
          )
          signal.throwIfAborted()
          if (answer) {
            return new Response(answer.body, {
              headers: { [EPOCH]: String(answer.revision) },
            })
          }
        }
        return new Promise<Response>((resolve, reject) => {
          let settled = false
          let clear = () => {
            settled = true
            cancel()
            cancelDeadline()
            signal.removeEventListener('abort', abort)
          }
          let abort = () => {
            clear()
            reject(signal.reason)
          }
          let done = (answer: Response) => {
            if (settled) {
              void answer.body?.cancel()
              return
            }
            clear()
            resolve(answer)
          }
          // A directory silent for PAUSED is one the runtime stopped running:
          // a read that names nobody then stands on the copy's kept row.
          let standing = async () => {
            if (!kept || !copy.kept || time.now() - began < PAUSED) return false
            let answer = await copy.kept(key).catch(() => null)
            if (!answer || settled || signal.aborted) return false
            door.stale = true
            used()
            done(
              new Response(answer.body, {
                headers: { [EPOCH]: String(answer.revision) },
              }),
            )
            return true
          }
          let fallback = async () => {
            try {
              let answer = await copy.read?.(key)
              // A miss cannot turn a healthy but slow first read into a 503, and
              // a fenced copy is no answer: the directory read keeps waiting.
              if (answer && !settled) {
                let accepted = await accept(answer.revision, answer.body)
                if (accepted) done(accepted)
                if (accepted) return true
              }
            } catch { /* Wait for the directory on a cold or fenced miss. */ }
            return !settled && await standing()
          }
          // Asked again while the directory says nothing: a copy fenced now
          // answers once its fence has stood past PAUSED (serving-copy.ts).
          let cancel = () => {}
          let ask = (after: number) => {
            cancel = time.after(after, async () => {
              late = true
              if (!await fallback() && !settled) ask(LOOK)
            })
          }
          ask(late ? 0 : STALL)
          let headers = new Headers(req.headers)
          headers.set(EPOCH, '1')
          let last = 'the directory read is still pending'
          let cancelDeadline = time.after(
            FENCE_WAIT,
            () => done(unavailable(last)),
          )
          signal.addEventListener('abort', abort, { once: true })
          // One read of the directory: an answer that stands, a refusal
          // included, or why nothing can be confirmed yet.
          let look = async (): Promise<Response | string> => {
            let answer: Response, body: string
            // Read whole: a deploy that restarts the directory cuts off the
            // answer it was sending as well as the call it was taking.
            try {
              answer = await reads.fetch(new Request(req, { headers }))
              if (signal.aborted) {
                await answer.body?.cancel()
                return last
              }
              body = await waiting(
                'directory_body_wait',
                () =>
                  spanned('body', () => answer.text(), mask(key).slice(0, 120)),
              )
            } catch (e) {
              if (!settled) await fallback()
              return `the directory did not answer: ${said(e)}`
            }
            if (signal.aborted) return last
            // A 5xx is the directory failing to answer for the moment, not
            // saying no: its own failure is reported where it happened.
            if (answer.status >= 500) {
              // Put back and not yet reconciled: no reread changes that.
              if (unreconciled(body)) return new Response(body, answer)
              return `the directory answered ${answer.status}: ${message(body)}`
            }
            if (!answer.ok) return new Response(body, answer)
            let epoch = answer.headers.get(EPOCH)
            if (epoch == null || !/^\d+$/.test(epoch)) {
              return 'the directory answered with no revision'
            }
            // The directory is the authority, and its answer stands as read: a
            // write it has fenced but not yet committed is one this read came
            // before. The copy is filled behind the answer, for a stall to fall
            // back on (`fill`).
            background(
              apart(() => fill(req, Number(epoch), key, body)).catch(() => {}),
            )
            return new Response(body, { headers: { [EPOCH]: epoch } })
          }
          void (async () => {
            // A directory that cannot answer for a moment has said nothing: a
            // deploy moves it, and the runtime fails a call into it while it
            // moves. That is a wait, never an answer: reread with backoff,
            // bounded by FENCE_WAIT, while the copy may answer meanwhile.
            for (let pause = 10; !settled; pause = Math.min(pause * 2, 250)) {
              let answer = await look()
              if (settled) return
              if (typeof answer != 'string') return done(answer)
              last = answer
              // The pause names what the directory said, so a request deadline
              // that comes before FENCE_WAIT reports the cause too.
              await waiting(
                'directory_retry_wait',
                () => sleep(pause, signal, time),
                last,
              )
            }
          })().catch((e) => {
            defect(e, { request: 'signed directory read' })
            done(unavailable(said(e)))
          })
        })
      },
    }
    return door
  }

  return { servingDirectory, publicDirectory, signedDirectory }
}

let unreconciled = (text: string): boolean => {
  try {
    return JSON.parse(text)?.error == UNRECONCILED
  } catch {
    return false
  }
}

// A failure's words, and a refusal body's `message` (@yaks/api), cut short:
// they ride in a sentence.
let said = (e: unknown) =>
  (e instanceof Error ? e.message : String(e))
    .slice(0, 300)
let message = (text: string) => {
  try {
    let { message } = JSON.parse(text)
    if (typeof message == 'string') return said(message)
  } catch { /* not a refusal body: its text is the message */ }
  return said(text)
}

/** Whether the copy says a revision is current, or why it has not: a copy
 * that cannot answer, moving with a deploy, has not said so. */
let current = async (
  copy: ServingCopyDoor,
  revision: number,
): Promise<true | string> => {
  try {
    return await copy.valid?.(revision)
      ? true
      : `the serving copy does not hold revision ${revision} current`
  } catch (e) {
    return `the serving copy did not answer: ${said(e)}`
  }
}
