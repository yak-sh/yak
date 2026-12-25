import { sha256 } from '@yaks/graph/sha256'
import { equal, test } from '@yaks/testing'
import type { Media, PosterStore } from './blob-posters.ts'
import { backfill } from './poster-backfill.ts'
import {
  type PosterInput,
  type PosterStep,
  type Stream,
  streamPoster,
  workPoster,
} from './stream-posters.ts'
import type { Signer } from './signer.ts'

let mp4 = new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode('ftypmp42')])
let png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
// Stands in for a host's signer: a token says its label and value in the open.
let signer: Signer = {
  signed: (label, value) => Promise.resolve(JSON.stringify([label, value])),
  opened: <T>(label: string, token: string) => {
    let [made, value] = JSON.parse(token)
    return Promise.resolve(made == label ? value as T : null)
  },
}

let key = (name: string) => `cinema/blobs/${sha256(name)}`
let frame = (name: string) =>
  `cinema/blobs/.posters/v1/${sha256(name)}/frame.jpg`

type Bytes = Uint8Array<ArrayBuffer>
let storeOf = (files: Map<string, Bytes>): PosterStore => ({
  open: (name) => {
    let bytes = files.get(name)
    return Promise.resolve(
      bytes
        ? {
          size: bytes.byteLength,
          version: '',
          read: () => Promise.resolve(new Blob([bytes]).stream()),
        }
        : null,
    )
  },
  put: (name, body) => Promise.resolve(void files.set(name, body as Bytes)),
})

let bucketOf = (files: Map<string, Bytes>, tick = () => {}) =>
  ({
    list: (
      { startAfter = '', limit }: { startAfter?: string; limit: number },
    ) => {
      let keys = [...files.keys()].sort().filter((k) => k > startAfter)
      return Promise.resolve({
        objects: keys.slice(0, limit).map((key) => ({ key, size: 32 })),
        truncated: keys.length > limit,
      })
    },
    get: (name: string) => {
      tick()
      return Promise.resolve({ arrayBuffer: () => files.get(name)!.buffer })
    },
  }) as unknown as Parameters<typeof backfill>[0]

let sweep = (
  files: Map<string, Bytes>,
  after?: string,
  clock?: { now: () => number; budget: number },
  tick?: () => void,
  limit?: number,
) => {
  let queued: string[] = []
  let page = backfill(
    bucketOf(files, tick),
    storeOf(files),
    (input: PosterInput) => Promise.resolve(void queued.push(input.key)),
    (_, error) => {
      throw error
    },
    { after, limit },
    clock,
  )
  return page.then((page) => ({ ...page, queued }))
}

test('a page queues the videos without a frame and never frames one itself', async () => {
  let files = new Map<string, Bytes>([
    [key('framed'), mp4],
    [frame('framed'), new Uint8Array([1])],
    [key('bare'), mp4],
    [key('photo'), png],
  ])
  let page = await sweep(files)
  equal(page.queued, [key('bare')])
  equal(
    page.videos.map((v) => [v.key, !!v.pending]).sort(),
    [[key('bare'), true], [key('framed'), false]].sort(),
  )
})

test('a page stops at its time budget and the next resumes after the last key it took', async () => {
  let files = new Map<string, Bytes>(
    ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => [key(n), mp4]),
  )
  let time = 0
  let clock = { now: () => time, budget: 2 }
  let pages = [await sweep(files, undefined, clock, () => void time++)]
  while (pages.at(-1)!.next) {
    pages.push(
      await sweep(files, pages.at(-1)!.next!, clock, () => void time++),
    )
  }
  equal(pages[0].scanned < files.size, true)
  equal(pages.flatMap((p) => p.queued).sort(), [...files.keys()].sort())
})

test("pages resume after a key, the last page's or one the caller names", async () => {
  let names = ['a', 'b', 'c', 'd', 'e']
  let files = new Map<string, Bytes>(names.map((n) => [key(n), mp4]))
  let keys = [...files.keys()].sort()
  let pages = [await sweep(files, undefined, undefined, undefined, 2)]
  while (pages.at(-1)!.next) {
    pages.push(await sweep(files, pages.at(-1)!.next!, undefined, undefined, 2))
  }
  equal(pages.map((p) => p.queued), [
    keys.slice(0, 2),
    keys.slice(2, 4),
    keys.slice(4),
  ])
  equal((await sweep(files, keys[2].slice(0, 20))).queued, keys.slice(2))
})

let step: PosterStep = {
  do: (_, __, run) => run(),
  sleep: () => Promise.resolve(),
}
// Repeats what a step's settings say, as Workflows does.
let repeating: PosterStep = {
  ...step,
  do: async (_, settings, run) => {
    for (let n = 0;; n++) {
      try {
        return await run()
      } catch (e) {
        if (n >= settings.retries.limit) throw e
      }
    }
  },
}
let jpeg = () =>
  new Response('still', { headers: { 'content-type': 'image/jpeg' } })
let mediaAnswering = (answer: () => Response): Media => ({
  input: () => ({
    transform: () => ({
      output: () => ({ response: () => Promise.resolve(answer()) }),
    }),
  }),
})
let streamed: string[] = []
let stream = {
  upload: (url: string) => {
    streamed.push(url)
    return Promise.reject(new Error('stop at Stream'))
  },
} as unknown as Stream

let work = async (media: Media) => {
  streamed.length = 0
  let files = new Map<string, Bytes>([[key('clip'), mp4]])
  let error = await workPoster(
    step,
    media,
    stream,
    storeOf(files),
    { key: key('clip'), mime: 'video/mp4' },
    signer,
    'yaks.app',
  ).catch((e: Error) => e.message)
  return [files.has(frame('clip')), streamed.length, error ?? null]
}

test('a queued poster is framed by Media when Media can, and by Stream when it cannot', async () => {
  equal(await work(mediaAnswering(jpeg)), [true, 0, null])
  let refused = () =>
    new Response(null, { status: 415, headers: { 'cf-media-error': '9402' } })
  equal(await work(mediaAnswering(refused)), [false, 1, 'stop at Stream'])
})

test('short videos seek to an earlier frame and Media timeouts fall through to Stream', async () => {
  let times: string[] = []
  let short: Media = {
    input: () => ({
      transform: () => ({
        output: ({ time }) => ({
          response: () => {
            times.push(time)
            return time == '0s' ? Promise.resolve(jpeg()) : Promise.reject(
              new Error(
                'MEDIA_TRANSFORMATION_ERROR 9401: Seek time exceeds media duration',
              ),
            )
          },
        }),
      }),
    }),
  }
  equal(await work(short), [true, 0, null])
  equal(times, ['2s', '1s', '0s'])
  let timedOut: Media = {
    input: () => {
      throw new Error('MEDIA_TRANSFORMATION_ERROR 9504: Request timed out')
    },
  }
  equal(await work(timedOut), [false, 1, 'stop at Stream'])
})

test('a Stream ingest that stops moving is deleted and started again, then fails loudly', async () => {
  let uploads = 0
  let deleted: string[] = []
  let counted: string[] = []
  let waits: string[] = []
  let stuck = {
    upload: () => Promise.resolve({ id: `v${++uploads}` }),
    video: (id: string) => ({
      details: () =>
        Promise.resolve({
          id,
          thumbnail: '',
          readyToStream: false,
          status: id == 'v2'
            ? { state: 'error', errorReasonCode: 'ERR_FETCH_ORIGIN_ERROR' }
            : { state: 'downloading', pctComplete: '0' },
        }),
      generateToken: () => Promise.resolve('t'),
      delete: () => Promise.resolve(void deleted.push(id)),
    }),
  } as unknown as Stream
  let retrying: PosterStep = {
    ...repeating,
    sleep: (name) => Promise.resolve(void waits.push(name)),
  }
  let error = await streamPoster(
    retrying,
    stuck,
    storeOf(new Map()),
    { key: key('big'), mime: 'video/mp4' },
    signer,
    'yaks.app',
    {
      observe: (e) => {
        if (e.kind == 'attempt-failed') counted.push(e.operation)
      },
    },
  ).catch((e: Error) => e.message)
  equal(uploads, 3)
  equal(deleted, ['v1', 'v2', 'v3'])
  equal(counted, ['ingest', 'ingest', 'ingest'])
  equal(waits.filter((name) => name.startsWith('Wait for video 2.')), [])
  equal(waits.length, 14)
  equal(error, 'Stream video poster download failed after 3 attempts')
})

test("only the workflow's steps repeat what Media and Stream fail", async () => {
  let sent = { media: 0, upload: 0 }
  let busy = (code: number) => () => {
    sent.media++
    return new Response(null, {
      status: 500,
      headers: { 'cf-media-error': String(code) },
    })
  }
  let down = {
    upload: () => {
      sent.upload++
      return Promise.reject(
        Object.assign(new Error('Stream is down'), { statusCode: 500 }),
      )
    },
  } as unknown as Stream
  let run = (code: number) =>
    workPoster(
      repeating,
      mediaAnswering(busy(code)),
      down,
      storeOf(new Map([[key('clip'), mp4]])),
      { key: key('clip'), mime: 'video/mp4' },
      signer,
      'yaks.app',
      { observe: () => {} },
    ).catch((e: Error) => e.message)
  equal(await run(9517), 'MEDIA_TRANSFORMATION_ERROR 9517: Media returned 500')
  equal(sent, { media: 3, upload: 0 })
  // A timeout goes on to Stream once Media's step is spent.
  equal(await run(9504), 'Stream is down')
  equal(sent, { media: 6, upload: 3 })
})
