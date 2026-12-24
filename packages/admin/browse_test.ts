import * as fs from '@yaks/file/io'
import { streamingFetch } from '@yaks/process/http'
import { type BrowseFrame, browseReply } from '@yaks/platform/browser-visit'
import { mockupAssets, mockupPath } from '@yaks/platform/browser-mockup'
import {
  BROWSE_BEAT,
  BROWSE_ID,
  BROWSE_IDLE,
  header,
  PROGRESS,
  readAsk,
  streamed,
  WIRE,
} from '@yaks/platform/browser-wire'
import { clock, equal, test } from '@yaks/testing'
import type { Browse } from './api.ts'
import { documentAt, mockupAt } from './browse-files.ts'
import { visit } from './browse.ts'
import { CallError } from '@yaks/tools/errors'

let asked = { url: 'https://yaks.app/manage' }
// A visit that takes one action, and how long its reply is waited for.
let tapping = { ...asked, view: { wait: 0 }, steps: [{ tap: 'button' }] }
let replyWait = 15_000 + browseReply({
  ...tapping,
  view: { width: 390, height: 844, wait: 0 },
})
let shot = (name: string, size: number) =>
  header({ kind: 'shot', name } satisfies BrowseFrame, size)
let end = header(
  {
    kind: 'result',
    result: {
      text: 'Seen',
      status: 200,
      duration: 20,
      errors: [],
      dialogs: [],
      console: [],
    },
  } satisfies BrowseFrame,
)

let answer = (chunks: (Uint8Array | Error)[]) =>
  new Response(
    streamed((async function* () {
      for (let chunk of chunks) {
        if (chunk instanceof Error) throw chunk
        yield chunk
      }
    })()),
    { headers: { 'content-type': WIRE, 'cf-ray': 'test-ray' } },
  )

// A transport that answers a visit's POST and its kept reply's GET apart.
let doors = (
  post: () => Response,
  kept: (asked: number) => Response,
) => {
  let calls = { post: 0, get: 0 }
  let send: typeof fetch = (_, init) =>
    Promise.resolve(
      init?.method == 'GET' ? kept(++calls.get) : (calls.post++, post()),
    )
  return { calls, send }
}
let notKept = () => Response.json({}, { status: 404 })

let inDir = async (run: (dir: string) => Promise<void>) => {
  let dir = await fs.makeTempDir()
  try {
    await run(dir)
  } finally {
    await fs.remove(dir, { recursive: true })
  }
}

test('a directory upload sends the same local files again after a lost answer', () =>
  inDir(async (dir) => {
    let root = `${dir}/mockup`
    await fs.mkdir(`${root}/images`, { recursive: true })
    let page = '<img src="images/picture.webp">'
    let picture = new Uint8Array([0, 255, 27])
    await fs.writeTextFile(`${root}/index.html`, page)
    await fs.writeFile(`${root}/images/picture.webp`, picture)
    await fs.writeTextFile(`${root}/.draft`, 'private')
    await fs.symlink('.draft', `${root}/link.txt`)
    let { url, mockup, upload } = await mockupAt(root, '/')
    let calls = 0
    let send: typeof fetch = async (input, init) => {
      // A kernel that keeps no replies.
      if (init?.method == 'GET') return new Response(null, { status: 405 })
      let req = new Request(input, init)
      let file = await readAsk<Browse>(req.body)
      try {
        let files = await mockupAssets(file.head.mockup!, file.size!, file.body)
        equal(
          new TextDecoder().decode(files.get(mockupPath(file.head.url)!)),
          page,
        )
        equal(files.get('/images/picture.webp'), picture)
        equal([...files.keys()].sort(), ['/images/picture.webp', '/index.html'])
      } finally {
        await file.close()
      }
      return ++calls == 1
        ? answer([shot('end', 2), new Uint8Array([1])])
        : answer([shot('end', 1), new Uint8Array([1]), end])
    }
    let got = await visit('session', { url, mockup }, dir, upload, send)
    equal(got.text, 'Seen')
    equal(calls, 2)
  }))

test('a read-only visit replaces a dropped answer with a whole one on a new connection', () =>
  inDir(async (dir) => {
    let opened = 0, ended = 0
    let bytes = new Uint8Array(180_000).fill(28)
    let ready = [
      shot('before', bytes.length),
      bytes,
      shot('end', 2),
      bytes.subarray(0, 2),
    ]
    let send = streamingFetch(() => {
      let first = ++opened == 1
      return {
        fetch: () =>
          Promise.resolve(
            first
              ? answer([
                shot('discard', 1),
                bytes.subarray(0, 1),
                shot('end', 2),
                new Error('connection lost'),
              ])
              : answer([...ready, end.subarray(0, 2), end.subarray(2)]),
          ),
        close: () => {
          ended++
        },
      }
    })
    let got = await visit('session', asked, dir, undefined, send)
    equal([opened, ended], [2, 2])
    equal(got.text, 'Seen')
    equal(got.files, [`${dir}/before.png`, `${dir}/end.png`])
    equal(await fs.readFile(got.files[0]), bytes)
    equal(await fs.readFile(got.files[1]), bytes.subarray(0, 2))
    equal(
      (await Array.fromAsync(fs.readDir(dir))).map((entry) => entry.name)
        .sort(),
      ['before.png', 'end.png'],
    )
  }))

test('a visit with actions reports an incomplete answer the kernel did not keep, without replaying or publishing its screenshots', () =>
  inDir(async (dir) => {
    let time = clock()
    let asking = Promise.withResolvers<void>()
    let { calls, send } = doors(
      () => answer([shot('end', 1), new Uint8Array([1])]),
      () => (asking.resolve(), notKept()),
    )
    await fs.writeTextFile(`${dir}/end.png`, 'previous')
    let failure = visit(
      'session',
      { ...asked, steps: [{ tap: 'button' }] },
      dir,
      undefined,
      send,
      undefined,
      time,
    ).catch((e: Error) => e)
    await asking.promise
    await time.advance(600_000)
    let message = (await failure as Error).message
    equal(message.includes('HTTP 200) (Cloudflare ray test-ray)'), true)
    equal(message.includes('asking for the reply the kernel kept'), true)
    equal(
      message.endsWith(
        'The browser may have taken the requested steps. Check the page before retrying.',
      ),
      true,
    )
    equal(calls.post, 1)
    equal(await fs.readTextFile(`${dir}/end.png`), 'previous')
    equal((await Array.fromAsync(fs.readDir(dir))).map((entry) => entry.name), [
      'end.png',
    ])
  }))

test('a gateway failure before the screenshot stream retries once with the same read-only visit', () =>
  inDir(async (dir) => {
    let calls = 0
    let send: typeof fetch = (_, init) =>
      Promise.resolve(
        init?.method == 'GET'
          ? new Response(null, { status: 405 })
          : ++calls == 1
          ? new Response('Admin forwarding failed', { status: 502 })
          : answer([shot('end', 1), new Uint8Array([1]), end]),
      )
    let got = await visit('session', asked, dir, undefined, send)
    equal(got.text, 'Seen')
    equal(calls, 2)
  }))

test('a deadline that cuts off the original connection can still return the same interactive visit', () =>
  inDir(async (dir) => {
    for (let hasHeaders of [false, true]) {
      let time = clock()
      let posted = Promise.withResolvers<void>()
      let asking = Promise.withResolvers<void>()
      let ids: (string | null)[] = []
      let posts = 0
      let gets = 0
      let send: typeof fetch = (_, init) => {
        ids.push(new Headers(init?.headers).get(BROWSE_ID))
        if (init?.method == 'GET') {
          if (++gets == 1) {
            asking.resolve()
            return Promise.resolve(notKept())
          }
          return Promise.resolve(
            answer([shot('end', 1), new Uint8Array([7]), end]),
          )
        }
        posts++
        if (!hasHeaders) {
          return new Promise((_, reject) => {
            let signal = init!.signal!
            signal.addEventListener('abort', () => reject(signal.reason))
            posted.resolve()
          })
        }
        return Promise.resolve(
          new Response(
            new ReadableStream({
              pull() {
                posted.resolve()
              },
            }),
            { headers: { 'content-type': WIRE } },
          ),
        )
      }
      let result = visit(
        'session',
        tapping,
        dir,
        undefined,
        send,
        undefined,
        time,
      ).catch((e: Error) => e)
      await posted.promise
      await time.advance(replyWait)
      // Without recovery, the POST's deadline would be the tool's result.
      let recovering = await Promise.race([
        asking.promise.then(() => true),
        result,
      ])
      equal(recovering, true)
      await time.advance(BROWSE_BEAT)
      let got = await result
      if (got instanceof Error) throw got
      equal(got.text, 'Seen')
      equal(await fs.readFile(got.files[0]), new Uint8Array([7]))
      equal([posts, gets], [1, 2])
      equal(!!ids[0], true)
      equal(new Set(ids).size, 1)
      equal(time.pending(), 0)
    }
  }))

test('the recovery deadline also ends a stalled kept reply without replaying actions', () =>
  inDir(async (dir) => {
    let time = clock()
    let reading = Promise.withResolvers<void>()
    let posts = 0
    let gets = 0
    let cancelled = false
    let send: typeof fetch = (_, init) => {
      if (init?.method != 'GET') {
        posts++
        return Promise.reject(new TypeError('connection lost before headers'))
      }
      gets++
      return Promise.resolve(
        new Response(
          new ReadableStream({
            pull() {
              reading.resolve()
            },
            cancel() {
              cancelled = true
            },
          }),
          { headers: { 'content-type': WIRE } },
        ),
      )
    }
    let result = visit(
      'session',
      tapping,
      dir,
      undefined,
      send,
      undefined,
      time,
    ).catch((e: Error) => e)
    await reading.promise
    await time.advance(replyWait)
    let failure = await result
    equal(
      failure instanceof Error && failure.message.includes(
        'kept browse reply deadline expired',
      ),
      true,
    )
    equal([posts, gets], [1, 1])
    equal(cancelled, true)
    equal(time.pending(), 0)
  }))

test('a selector in a wait step is refused before posting or setting a deadline', () =>
  inDir(async (dir) => {
    let time = clock()
    let sent = false
    let send: typeof fetch = () => {
      sent = true
      return Promise.resolve(answer([end]))
    }
    let input = JSON.parse('{"steps":[{"tap":"a"},{"wait":"#invite-email"}]}')
    let got = await visit(
      'session',
      { ...asked, ...input },
      dir,
      undefined,
      send,
      undefined,
      time,
    ).catch((e: Error) => e)
    equal(got instanceof CallError && got.code, 'arguments')
    equal(
      got instanceof Error && got.message,
      'steps[1].wait takes nonnegative milliseconds.',
    )
    equal(sent, false)
    equal(time.pending(), 0)
  }))

test('a complete result publishes its files while the HTTP body is still open', () =>
  inDir(async (dir) => {
    let cancelled = false
    let send: typeof fetch = () =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(shot('end', 1))
              controller.enqueue(new Uint8Array([7]))
              controller.enqueue(end)
            },
            cancel() {
              cancelled = true
            },
          }),
          { headers: { 'content-type': WIRE } },
        ),
      )
    let time = clock()
    let got = await visit(
      'session',
      asked,
      dir,
      undefined,
      send,
      undefined,
      time,
    )
    equal(got.text, 'Seen')
    equal(await fs.readFile(got.files[0]), new Uint8Array([7]))
    equal(cancelled, true)
  }))

test('a visit keeps its result when the screenshot directory disappears', () =>
  inDir(async (dir) => {
    let to = `${dir}/new/output`
    let calls = 0
    let send: typeof fetch = () => {
      calls++
      return Promise.resolve(
        new Response(
          streamed((async function* () {
            yield shot('before', 1)
            yield new Uint8Array([7])
            await fs.remove(to, { recursive: true })
            yield shot('end', 1)
            yield new Uint8Array([8])
            yield end
          })()),
          { headers: { 'content-type': WIRE } },
        ),
      )
    }
    let got = await visit(
      'session',
      { ...asked, steps: [{ tap: 'button' }] },
      to,
      undefined,
      send,
    )
    equal(calls, 1)
    equal(got.text, 'Seen')
    equal(got.files, [])
    equal(got.missingShots, true)
  }))

test('an interactive visit whose stream goes silent receives its result or failure as the kernel kept it', () =>
  inDir(async (dir) => {
    let progress = header(
      {
        kind: 'progress',
        stage: 'taking step 1',
        ms: 2_000,
      } satisfies BrowseFrame,
    )
    let failure = header(
      {
        kind: 'result',
        result: {
          failed: 'The browser session closed while taking step 1',
          duration: 17_000,
        },
      } satisfies BrowseFrame,
    )
    for (
      let { reply, expected } of [
        {
          reply: [shot('end', 1), new Uint8Array([7]), end],
          expected: 'Seen',
        },
        {
          reply: [failure],
          expected: 'The browser session closed while taking step 1',
        },
      ]
    ) {
      let time = clock()
      let silent = Promise.withResolvers<void>()
      let asking = Promise.withResolvers<void>()
      let { calls, send } = doors(
        () =>
          new Response(
            streamed((async function* () {
              yield progress
              silent.resolve()
              await new Promise(() => {})
            })()),
            { headers: { 'content-type': WIRE, [PROGRESS]: '1' } },
          ),
        (asked) => asked == 1 ? (asking.resolve(), notKept()) : answer(reply),
      )
      let failures: string[] = []
      let result = visit(
        'session',
        { ...asked, steps: [{ tap: 'button' }] },
        dir,
        undefined,
        send,
        (e) => {
          failures.push(e.message)
        },
        time,
      ).catch((e: Error) => e)
      await silent.promise
      await time.advance(BROWSE_IDLE)
      await asking.promise
      await time.advance(BROWSE_BEAT)
      let got = await result
      equal(calls, { post: 1, get: 2 })
      equal(failures.length, 1)
      equal(got instanceof Error ? got.message : got.text, expected)
      if (!(got instanceof Error)) {
        equal(await fs.readFile(got.files[0]), new Uint8Array([7]))
      }
    }
  }))

test('a silent stream fetches the kept reply of a read-only visit and describes the last phase', () =>
  inDir(async (dir) => {
    let time = clock()
    let listening = Promise.withResolvers<void>()
    let calls = 0
    let signal: AbortSignal | null | undefined
    let send: typeof fetch = (_, init) => {
      if (++calls != 1) {
        return Promise.resolve(
          answer([shot('end', 1), new Uint8Array([7]), end]),
        )
      }
      signal = init?.signal
      let sent = false
      let body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent) {
            listening.resolve()
            return
          }
          controller.enqueue(header(
            {
              kind: 'progress',
              stage: 'waiting for the page to reach DOMContentLoaded',
              ms: 2_000,
            } satisfies BrowseFrame,
          ))
          sent = true
        },
      }, { highWaterMark: 0 })
      return Promise.resolve(
        new Response(body, {
          headers: {
            'content-type': WIRE,
            [PROGRESS]: '1',
            'cf-ray': 'stalled-ray',
          },
        }),
      )
    }
    let failures: string[] = []
    let result = visit(
      'session',
      { url: 'https://yaks.app/app/~token/?query=private' },
      dir,
      undefined,
      send,
      (e) => {
        failures.push(e.message)
      },
      time,
    )
    await listening.promise
    await time.advance(BROWSE_IDLE)
    equal((await result).text, 'Seen')
    equal(calls, 2)
    equal(signal?.aborted, true)
    equal(failures, [
      '/api/browse lost its answer (HTTP 200) (Cloudflare ray stalled-ray) for https://yaks.app/app/<preview> while waiting for the page to reach DOMContentLoaded (2000 ms in the browser service) after 8000 ms: no browse bytes for 8 seconds. Try the visit again.',
    ])
  }))

test('a visit still answering survives a stall of the process that reads it', () =>
  inDir(async (dir) => {
    let time = clock()
    let listening = Promise.withResolvers<void>()
    let reply!: ReadableStreamDefaultController<Uint8Array>
    let { calls, send } = doors(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start: (controller) => {
              reply = controller
            },
            pull: () => listening.resolve(),
          }, { highWaterMark: 0 }),
          { headers: { 'content-type': WIRE, [PROGRESS]: '1' } },
        ),
      () => new Response(null, { status: 405 }),
    )
    let failures: string[] = []
    let result = visit(
      'session',
      tapping,
      dir,
      undefined,
      send,
      (e) => {
        failures.push(e.message)
      },
      time,
    ).catch((e: Error) => e)
    await listening.promise
    time.stall(BROWSE_IDLE + 2 * BROWSE_BEAT)
    for (let part of [shot('end', 1), new Uint8Array([7]), end]) {
      reply.enqueue(part)
    }
    let got = await result
    equal(got instanceof Error ? got.message : got.text, 'Seen')
    equal(failures, [])
    equal(calls, { post: 1, get: 0 })
    equal(time.pending(), 0)
  }))

test('a local page or mockup that is not there is the caller’s to correct', () =>
  inDir(async (dir) => {
    let codes = await Promise.all([
      documentAt(`${dir}/gone.html`),
      mockupAt(`${dir}/gone`, '/'),
    ].map((asked) =>
      asked.then(() => null, (e) => e instanceof CallError ? e.code : e)
    ))
    equal(codes, ['html_file', 'mockup_directory'])
  }))
