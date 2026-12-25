// What a repository served over smart HTTP says of its history, asked of the
// server in one small request each, with no clone. A fetch that wants a commit
// and has another is answered with the objects missing between them: none when
// the one held already contains the one wanted. Trees are filtered out, so a
// pack holds commits alone, and only its header is read.
import { holding } from '@yaks/blob'
import {
  AttemptFailure,
  call,
  type Failure,
  type Observe,
  original,
} from '@yaks/outside'
import { passing } from '@yaks/outside/http'
import { concat } from './oid.ts'
import { DELIM, FLUSH, mark, pkt, read } from './pkt.ts'

/** How a repository is asked. */
export type Asking = {
  fetch?: typeof fetch
  signal?: AbortSignal
  observe?: Observe
}

let text = new TextDecoder()
let sha = /^[0-9a-f]{40}$/
let hex = /^[0-9a-f]{4}$/
// A single ref and any names sharing its prefix.
let REF_BYTES = 256 * 1024
let WAIT = 5_000
let TRANSPORT = Symbol('transport')

let transient = ({ response, error }: Failure) =>
  response === TRANSPORT ||
  (response instanceof Response && passing(response.status)) ||
  (error instanceof Error && error.name == 'TimeoutError')

let post = async <T>(
  repo: string,
  command: string,
  args: string[],
  { fetch: go = fetch, signal, observe }: Asking,
  answer: (body: ReadableStream<Uint8Array>) => Promise<T>,
): Promise<T> => {
  let read = await call(
    {
      service: new URL(repo).host,
      name: `git upload-pack ${command}`,
      replay: { kind: 'read' },
      attemptTimeout: WAIT,
      transient,
    },
    async (signal) => {
      let r = await go(`${repo}.git/git-upload-pack`, {
        method: 'POST',
        // Refuse redirects; workerd throws on `error`.
        redirect: 'manual',
        headers: {
          'content-type': 'application/x-git-upload-pack-request',
          'git-protocol': 'version=2',
          'user-agent': 'git/yaks',
        },
        body: concat([
          pkt(`command=${command}\n`),
          pkt('object-format=sha1'),
          mark(DELIM),
          ...args.map((a) => pkt(a + '\n')),
          mark(FLUSH),
        ]),
        signal,
      }).catch((error) => {
        throw new AttemptFailure({ error, response: TRANSPORT })
      })
      if (r.ok && r.body) return { value: await answer(r.body) }
      await r.body?.cancel()
      let error = new Error(
        `git: ${repo} answered ${command} with HTTP ${r.status}`,
      )
      if (passing(r.status)) throw new AttemptFailure({ error, response: r })
      return { error }
    },
    { signal, observe },
  ).catch((error) => {
    throw original(error)
  })
  if ('error' in read) throw read.error
  return read.value
}

/** The commit a branch of `repo` (its web address, without `.git`) points at,
 * or undefined where it has no such branch. */
export let headOf = async (
  repo: string,
  branch = 'main',
  asking: Asking = {},
): Promise<string | undefined> => {
  let ref = `refs/heads/${branch}`
  return await post(
    repo,
    'ls-refs',
    [`ref-prefix ${ref}`],
    asking,
    async (body) => {
      let bytes = await holding({ stream: body }, REF_BYTES)
      if (!(bytes instanceof Uint8Array)) {
        await bytes.stream.cancel()
        throw new Error('git: branch ref answer too large')
      }
      let lines = read(bytes)
      let head = lines.map((l) => String(l).split(' '))
        .find(([, name]) => name == ref)?.[0]
      if (head && !sha.test(head)) throw new Error('git: invalid branch head')
      return head
    },
  )
}

// How many objects the pack in a fetch's answer holds, or null where the
// server has no such commit. The rest of the answer is left unread.
let packed = async (body: ReadableStream<Uint8Array>, commit: string) => {
  let reader = body.getReader()
  let held = new Uint8Array(), pack = new Uint8Array()
  try {
    for (;;) {
      while (held.length >= 4) {
        let head = text.decode(held.subarray(0, 4))
        if (!hex.test(head)) throw new Error('git: unreadable pkt-line')
        let size = parseInt(head, 16)
        if (held.length < size) break
        let line = held.subarray(4, Math.max(size, 4))
        held = held.slice(Math.max(size, 4))
        if (line[0] == 1) pack = concat([pack, line.subarray(1)])
        let said = text.decode(line).trim()
        if (said == `ERR upload-pack: not our ref ${commit}`) return null
        if (line[0] == 3 || said.startsWith('ERR ')) {
          throw new Error(`git: ${said}`)
        }
        if (pack.length >= 12) {
          let header = new DataView(pack.buffer, pack.byteOffset)
          if (
            text.decode(pack.subarray(0, 4)) != 'PACK' ||
            ![2, 3].includes(header.getUint32(4))
          ) {
            throw new Error('git: unreadable pack header')
          }
          return header.getUint32(8)
        }
      }
      let { done, value } = await reader.read()
      if (done || !value) {
        throw new Error('git: the answer ended before its pack')
      }
      held = concat([held, value])
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

/** Whether `head`'s history in `repo` contains `commit`, both full ids. A
 * commit the repository was never sent is in no history of it. */
export let contains = async (
  repo: string,
  head: string,
  commit: string,
  asking: Asking = {},
): Promise<boolean> => {
  if (!sha.test(head) || !sha.test(commit)) {
    throw new Error('git: expected full commit ids')
  }
  return head == commit || await post(
    repo,
    'fetch',
    [
      'no-progress',
      'filter tree:0',
      `want ${commit}`,
      `have ${head}`,
      'done',
    ],
    asking,
    async (body) => await packed(body, commit) === 0,
  )
}
