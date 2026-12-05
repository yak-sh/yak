import * as fs from '@yaks/file/io'
import { type Clock, sleep, system } from '@yaks/fp'
import { streamingFetch } from '@yaks/process/http'
import { CallError } from '@yaks/tools/errors'
import {
  BROWSE_REPLY,
  type BrowseFrame,
  checkBrowseWaits,
  waitRoom,
} from '@yaks/platform/browser-visit'
import {
  BROWSE_BEAT,
  BROWSE_IDLE,
  browsePage,
  frames,
  IncompleteBrowse,
  PROGRESS,
  WIRE,
} from '@yaks/platform/browser-wire'
import {
  type Browse,
  browse,
  browseAnswer,
  type Browsed,
  type BrowseFile,
  browseKept,
  replayBrowse,
  traced,
} from './api.ts'
import { FORWARDED } from './forward.ts'

let missing = (e: unknown): undefined => {
  if (!fs.isNotFound(e)) throw e
}

let scratch = async (to: string) => {
  await fs.mkdir(to, { recursive: true })
  return await fs.makeTempDir({ dir: to, prefix: '.browse-' })
}

let receive = async (
  path: string | undefined,
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
) => {
  using file = path == null ? undefined : await fs.open(path, {
    createNew: true,
    write: true,
    mode: 0o600,
  }).catch(missing)
  await body.pipeTo(
    new WritableStream<Uint8Array>({
      async write(chunk) {
        // Keep reading the browser's reply even if the caller's scratch is gone.
        if (!file) return
        for (let at = 0; at < chunk.length;) {
          let wrote = await file.write(chunk.subarray(at))
          if (!wrote) throw new Error('Could not write the screenshot')
          at += wrote
        }
      },
    }),
    { signal },
  )
  return file != null
}

let screenshots = async (
  source: ReadableStream<Uint8Array> | null,
  to: string,
  signal: AbortSignal,
  progress: (stage: string) => void,
): Promise<Browsed & { files: string[]; missingShots: boolean }> => {
  let temp = await scratch(to).catch(missing)
  let staging = temp
  let next = 0
  let files: [name: string, slot: number][] = []
  let result: BrowseFrame & { kind: 'result' } | undefined
  try {
    for await (let { head, body } of frames<BrowseFrame>(source)) {
      if (head.kind == 'progress' && !body) {
        progress(`${head.stage} (${head.ms} ms in the browser service)`)
      } else if (head.kind == 'reset' && !body) {
        files = []
        progress('waiting for the browser to render the page')
      } else if (head.kind == 'shot' && body) {
        // A recording's frames are JPEGs and say so; a screenshot is a PNG.
        let name = head.name.replace(/[^\w.-]+/g, '-')
        if (!name.endsWith('.jpg')) name += '.png'
        let slot = next++
        progress(`receiving screenshot ${name}`)
        if (!await receive(staging && `${staging}/${slot}`, body, signal)) {
          staging = undefined
        }
        files.push([name, slot])
        progress(`waiting for the next frame after ${name}`)
      } else if (head.kind == 'result' && !body) {
        result = head
        break
      } else {
        throw new IncompleteBrowse('invalid browse frame')
      }
    }
    if (!result) throw new IncompleteBrowse('missing browse result')
    let said = result.result
    if ('failed' in said) {
      if (said.refusal) throw new CallError(said.refusal, said.failed)
      throw new Error(said.failed)
    }
    if (files.at(-1)?.[0] != 'end.png') {
      throw new IncompleteBrowse('missing final screenshot')
    }
    let latest = new Map(files)
    let published = new Set<string>()
    if (staging) {
      for (let [name, slot] of latest) {
        let moved = await fs.rename(`${staging}/${slot}`, `${to}/${name}`)
          .then(() => true, missing)
        if (!moved) break
        published.add(name)
      }
    }
    return {
      ...said,
      files: files.flatMap(([name]) =>
        published.has(name) ? [`${to}/${name}`] : []
      ),
      missingShots: published.size != latest.size,
    }
  } finally {
    if (temp) await fs.remove(temp, { recursive: true, force: true })
  }
}

let waitFor = (asked: Browse) =>
  15_000 + BROWSE_REPLY + waitRoom({
    ...asked,
    view: { width: 390, height: 844, wait: 1000, ...asked.view },
  })

// The kernel keeps a visit's whole reply once the visit ends
// (workers/yak/browser.ts `keptKey`), so a stream lost on its way here is
// asked for again by its id until the reply deadline. Not kept yet is a 404;
// another refusal, such as a kernel that keeps no replies, ends the search.
let keptReply = async (
  session: string,
  id: string,
  fetch: typeof globalThis.fetch | undefined,
  time: Clock,
  signal: AbortSignal,
) => {
  while (!signal.aborted) {
    let r = await browseKept(session, id, signal, fetch).catch(() => undefined)
    if (r?.ok && r.headers.get('content-type') == WIRE) return r
    await r?.body?.cancel().catch(() => {})
    if (r && r.status < 500 && r.status != 404) return
    await sleep(BROWSE_BEAT, signal, time)
  }
}

let attempt = async (
  session: string,
  asked: Browse,
  to: string,
  file: BrowseFile | undefined,
  connect: typeof fetch,
  time: Clock,
  recovered?: (e: Error) => void | Promise<void>,
) => {
  let fetch = session.startsWith(FORWARDED) ? undefined : connect
  let stop = new AbortController()
  let signal = stop.signal
  let start = time.now()
  let id = crypto.randomUUID()
  let headersAt: number | undefined
  let lastByte: number | undefined
  let bytes = 0
  let stage = 'waiting for browse response headers'
  let staged = (next: string) => {
    stage = next
  }
  let replay = replayBrowse(asked)
  let wait = waitFor(asked)
  let deadline = new Error('browse reply deadline expired')
  let cancel = time.after(wait, () => stop.abort(deadline))
  let idle = () => {}
  let heard = () => {
    idle()
    idle = time.after(
      BROWSE_IDLE,
      () =>
        stop.abort(
          new Error(`no browse bytes for ${BROWSE_IDLE / 1000} seconds`),
        ),
    )
  }
  let response: Response | undefined
  let kept: Response | undefined
  // The signal of the stream being read: the visit's, then the kept reply's.
  let live = signal
  let lost = (cause: unknown) => {
    let where = response ? ` (HTTP ${response.status})${traced(response)}` : ''
    let reason = live.aborted ? live.reason : cause
    let detail = live.aborted || cause instanceof IncompleteBrowse
      ? (reason as Error).message
      : 'connection failed'
    let loss = `/api/browse lost its answer${where} for ${
      browsePage(asked.url)
    } while ${stage} after ${time.now() - start} ms`
    return Object.assign(
      new IncompleteBrowse(
        `${loss}: ${detail}. ${
          replay
            ? 'Try the visit again.'
            : 'The browser may have taken the requested steps. Check the page before retrying.'
        }`,
        {
          cause: new Error(
            [
              `Browse request ${id}`,
              session.startsWith(FORWARDED)
                ? 'through admin forwarder'
                : 'direct',
              headersAt == null
                ? 'no headers'
                : `headers at ${headersAt - start} ms`,
              `${bytes} reply bytes`,
              lastByte == null
                ? 'no body bytes'
                : `last byte at ${lastByte - start} ms`,
            ].join('; '),
            { cause: reason },
          ),
        },
      ),
      { fault: 'browse lost its answer' },
    )
  }
  let interrupted = (cause: unknown) =>
    live.aborted || cause instanceof IncompleteBrowse
  try {
    try {
      response = await browse(session, asked, file, signal, fetch, id)
      headersAt = time.now()
      await browseAnswer(response)
      stage = 'waiting for the first browse frame'
      // The browser beats every two seconds while the kernel reads its reply,
      // so a gap means the stream was lost on its way here.
      let watching = response.headers.get(PROGRESS) == '1'
      if (watching) heard()
      let source = response.body?.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            bytes += chunk.byteLength
            lastByte = time.now()
            if (watching) heard()
            controller.enqueue(chunk)
          },
        }),
        { signal },
      ) ?? null
      return await screenshots(source, to, signal, staged)
    } catch (cause) {
      if (!interrupted(cause) && (response || !(cause instanceof TypeError))) {
        throw cause
      }
      let dropped = lost(cause)
      cancel()
      idle()
      stop.abort(cause)
      await recovered?.(dropped)
      stage = 'asking for the reply the kernel kept'
      // The POST's timeout only ends that connection. Even with no headers,
      // the kernel may have finished and kept the reply. Give its GET time of
      // its own if there is little or none of the original budget left.
      let recovery = new AbortController()
      live = recovery.signal
      let left = signal.reason === deadline
        ? 0
        : wait - Math.max(0, time.now() - start)
      cancel = time.after(Math.max(BROWSE_IDLE, left), () =>
        recovery.abort(
          new Error('kept browse reply deadline expired', { cause: dropped }),
        ))
      kept = await keptReply(session, id, fetch, time, live)
      if (!kept) throw live.aborted ? lost(dropped) : dropped
      try {
        let source = kept.body?.pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>(),
          { signal: live },
        ) ?? null
        return await screenshots(source, to, live, staged)
      } catch (cause) {
        if (interrupted(cause)) throw lost(cause)
        throw cause
      }
    }
  } finally {
    cancel()
    idle()
    await response?.body?.cancel().catch(() => {})
    await kept?.body?.cancel().catch(() => {})
  }
}

export let visit = async (
  session: string,
  asked: Browse,
  to: string,
  file?: BrowseFile,
  connect = streamingFetch(),
  recovered?: (e: Error) => void | Promise<void>,
  time = system,
) => {
  checkBrowseWaits(asked.view, asked.steps)
  try {
    return await attempt(session, asked, to, file, connect, time, recovered)
  } catch (e) {
    if (e instanceof IncompleteBrowse && replayBrowse(asked)) {
      await recovered?.(e)
      return await attempt(session, asked, to, file, connect, time)
    }
    throw e
  }
}
