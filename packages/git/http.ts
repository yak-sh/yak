// Git's smart HTTP protocol, version 2, read-only: the two endpoints a
// `git clone` calls, written as a `Request` in and a `Response` out. Whatever
// mounts them decides what a repository is — a set of refs and an object
// reader — and this file decides nothing else.
//
//   GET  <repo>/info/refs?service=git-upload-pack   what this server supports
//   POST <repo>/git-upload-pack                     ls-refs, and fetch
//
// Version 2 is two round trips and nothing is discovered twice. The
// advertisement lists only what the server supports — no refs, unlike version
// 0, which sent every ref to a client that wanted one of them. The refs are
// the response to `ls-refs`, and a packfile is the response to `fetch`, both
// POSTed to the one endpoint with a `command=` line saying which.
//
// We advertise what we implement. No `shallow`, no `filter`, no
// `packfile-uris`, no `wait-for-done`, no `object-format=sha256`: a capability
// named here is one a client may rely on, and a client that is never told
// about shallow clones never asks for one. `server-option` is named because
// ignoring the options is the whole of implementing it.
//
// A `fetch` gets the objects its wants reach minus the ones its haves reach.
// Once the client sends `done` or offers a common commit, the response carries
// a pack. A stateless client that hears only `NAK` can drop the haves it sent.
//
// A want must be reachable from A ref. Anything else would serve an object
// that was unlinked or never published to whoever guessed its id — the same
// rule as Git's own `uploadpack.allowAnySHA1InWant=false`. The common case is
// a want that is a ref, checked against a set; only a want that is not a
// branch tip pays for the walk.
//
// The packfile section is side-band framed, as version 2 requires: band 1 is
// the packfile itself. Band 2 is progress nobody asked for, and band 3 is an
// error, which we instead send as an `ERR` line before any section, where the
// client reports it as the server's own words.

import type { Objects } from './objects.ts'
import { concat } from './oid.ts'
import { BAND, band, DELIM, FLUSH, mark, type Pkt, pkt, read } from './pkt.ts'

/** One ref: its full name, and the object it points at. */
export type Ref = { name: string; oid: string }

/** A repository's refs, in the form these handlers need them. */
export type Refs = {
  /** every ref, by full name: `refs/heads/main`, not `main` */
  list: () => Promise<Ref[]>
  /** the ref HEAD symbolically points at; `refs/heads/main` by default */
  head?: string
}

/** What HEAD points at when a repository does not say otherwise. */
export let MAIN = 'refs/heads/main'
export let DRAFT = 'refs/heads/draft'

/**
 * What this server supports, in the order Git writes it. `agent` is a courtesy
 * line every implementation sends; the rest is the contract.
 */
export let CAPS: string[] = [
  'version 2',
  'agent=yaks',
  'ls-refs',
  'fetch',
  'object-format=sha1',
  'server-option',
]

/** The one service served: a clone's and a fetch's. */
export let SERVICE = 'git-upload-pack'

export let RECEIVE = 'git-receive-pack'

let plain = (status: number, says: string) =>
  new Response(says, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })

let git = (type: string, body: BodyInit) =>
  new Response(body, {
    headers: {
      'content-type': `application/x-git-upload-pack-${type}`,
      'cache-control': 'no-cache',
    },
  })

// The `Git-Protocol` header a version 2 client sends. It holds `key=value`
// pairs joined by `:`, so the version is looked for among them rather than
// compared against the whole header value.
let v2 = (req: Request) =>
  (req.headers.get('git-protocol') ?? '').split(':').includes('version=2')

let OLD = 'git: this server speaks protocol v2 only — git 2.26 or newer, or ' +
  '`git -c protocol.version=2 clone`\n'

/**
 * The response to `GET <repo>/info/refs?service=git-upload-pack`: the service
 * line smart HTTP opens with, then {@link CAPS}.
 *
 * It has no refs parameter, because a version 2 advertisement carries no refs
 * — that is the point of version 2, and `ls-refs` is where a client asks for
 * them.
 */
export let advertise = (req: Request): Response => {
  if (new URL(req.url).searchParams.get('service') != SERVICE) {
    return plain(404, `git: only ${SERVICE} is served here\n`)
  }
  if (!v2(req)) return plain(400, OLD)
  return git(
    'advertisement',
    concat([
      pkt(`# service=${SERVICE}\n`),
      mark(FLUSH),
      ...CAPS.map((c) => pkt(c + '\n')),
      mark(FLUSH),
    ]),
  )
}

// A request body read as packets, un-gzipped if the client gzipped it (Git
// does, once the haves grow past a kilobyte).
let asked = async (req: Request): Promise<Pkt[]> => {
  let body = req.body ?? new Blob([]).stream()
  if (req.headers.get('content-encoding') == 'gzip') {
    body = body.pipeThrough(new DecompressionStream!('gzip'))
  }
  return read(new Uint8Array(await new Response(body).arrayBuffer()))
}

/** A command as it arrives: its name, the capabilities before the delimiter,
 * and the arguments after it. */
type Said = { command: string; caps: string[]; args: string[] }

let parse = (pkts: Pkt[]): Said => {
  let caps: string[] = []
  let args: string[] = []
  let past = false
  for (let p of pkts) {
    if (typeof p == 'number') {
      if (p == FLUSH) break
      if (p == DELIM) past = true
      continue
    }
    ;(past ? args : caps).push(p)
  }
  let said = (list: string[], key: string) =>
    list.find((c) => c.startsWith(key + '='))?.slice(key.length + 1)
  return { command: said(caps, 'command') ?? '', caps, args }
}

let err = (says: string) => git('result', pkt(`ERR ${says}`))

let body = (lines: Uint8Array[]) =>
  git('result', concat([...lines, mark(FLUSH)]))

let value = (args: string[], key: string) =>
  args.filter((a) => a.startsWith(key + ' ')).map((a) =>
    a.slice(key.length + 1)
  )

// `ls-refs`: every ref, HEAD first. `symrefs` asks what HEAD points at;
// `peel` asks for a tag's own target, which does nothing until something here
// writes a tag; `ref-prefix` is a filter the client offers as a hint and the
// server is free to ignore — we honour it, because it is one comparison.
let lsRefs = async (args: string[], refs: Refs): Promise<Response> => {
  let all = await refs.list()
  let head = refs.head ?? MAIN
  let tip = all.find((r) => r.name == head)
  let sorted = [...all].sort((a, b) => a.name < b.name ? -1 : 1)
  let listed = tip ? [{ ...tip, name: 'HEAD', sym: head }, ...sorted] : sorted
  let prefixes = value(args, 'ref-prefix')
  let symrefs = args.includes('symrefs')
  return body(
    listed
      .filter((r) =>
        !prefixes.length || prefixes.some((p) => r.name.startsWith(p))
      )
      .map((r) =>
        pkt(
          `${r.oid} ${r.name}` +
            (symrefs && 'sym' in r ? ` symref-target:${r.sym}` : '') + '\n',
        )
      ),
  )
}

// Every byte of the response to a `fetch` that is getting a packfile: the
// section header, the packfile in band 1, and the flush that ends the
// response. The packfile arrives in whatever chunks ./pack.ts wrote it in, so
// it is re-cut here to the largest a packet can hold — one side-band packet
// per zlib chunk would spend five bytes on each one.
async function* packfile(
  prepare: () => Promise<ReadableStream<Uint8Array>>,
  progress: boolean,
  failed?: (reason: unknown) => void,
  ready = false,
) {
  if (ready) {
    yield pkt('acknowledgments\n')
    yield pkt('ready\n')
    yield mark(DELIM)
  }
  yield pkt('packfile\n')
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    let packing = prepare()
    // Keep the HTTP connection active while a large history is enumerated.
    // Wait on the same pack computation after each progress packet.
    if (progress) {
      for (;;) {
        let cancel = () => {}
        let ready = await Promise.race([
          packing,
          new Promise<undefined>((resolve) => {
            let timer = setTimeout(resolve, 5_000)
            cancel = () => clearTimeout(timer)
          }),
        ]).finally(cancel)
        if (ready) break
        yield band(2, new TextEncoder().encode('Enumerating objects…\r'))
      }
    }
    reader = (await packing).getReader()
    let rest: Uint8Array = new Uint8Array(0)
    while (true) {
      let got = await reader.read()
      if (got.done) break
      let bytes = got.value
      if (rest.length) {
        let n = BAND - rest.length
        rest = concat([rest, bytes.subarray(0, n)])
        if (rest.length < BAND) continue
        yield band(1, rest)
        bytes = bytes.subarray(n)
      }
      let i = 0
      for (; i + BAND <= bytes.length; i += BAND) {
        yield band(1, bytes.subarray(i, i + BAND))
      }
      rest = bytes.subarray(i)
    }
    if (rest.length) yield band(1, rest)
  } catch (error) {
    failed?.(error)
    yield band(3, new TextEncoder().encode('Could not prepare the Git pack.\n'))
  } finally {
    if (reader) {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }
  yield mark(FLUSH)
}

let streamed = (it: AsyncGenerator<Uint8Array>) =>
  new ReadableStream<Uint8Array>({
    pull: async (c) => {
      let { value, done } = await it.next()
      done ? c.close() : c.enqueue(value)
    },
    cancel: () => void it.return(undefined),
  })

// `fetch`: the wants minus the haves, as a packfile — or the acknowledgments
// section, when the client has not finished listing what it holds.
let fetch = async (
  args: string[],
  refs: Refs,
  from: Objects,
  failed?: (reason: unknown) => void,
): Promise<Response> => {
  let wants = [...new Set(value(args, 'want'))]
  let haves = value(args, 'have')
  let negotiating = !args.includes('done')
  let nak = () => body([pkt('acknowledgments\n'), pkt('NAK\n')])
  if (negotiating && (!haves.length || !wants.length)) {
    return nak()
  }
  if (!wants.length) return body([])

  let tips = new Set((await refs.list()).map((r) => r.oid))
  let stray = wants.filter((w) => !tips.has(w))
  if (stray.length) {
    let ours = new Set(await from.reach([...tips]))
    let bad = stray.find((w) => !ours.has(w))
    if (bad) return err(`upload-pack: not our ref ${bad}`)
  }
  if (negotiating) {
    let known = from.common
      ? await from.common(wants, haves)
      : haves.filter(Set.prototype.has, new Set(await from.reach(wants)))
    if (!known.length) return nak()
    haves = known
  }
  return git(
    'result',
    streamed(packfile(
      () => from.pack(wants, haves),
      !args.includes('no-progress'),
      failed,
      negotiating,
    )),
  )
}

/**
 * The response to `POST <repo>/git-upload-pack`: one command in, one response
 * out.
 *
 * The caller has already decided that this repository may be read
 * (./door.ts).
 */
export let uploadPack = async (
  req: Request,
  refs: Refs,
  from: Objects,
  failed?: (reason: unknown) => void,
): Promise<Response> => {
  if (req.method != 'POST') return plain(405, 'git: POST\n')
  if (!v2(req)) return plain(400, OLD)
  let { command, caps, args } = parse(await asked(req))
  let format = caps.find((c) => c.startsWith('object-format='))
  if (format && format != 'object-format=sha1') {
    return err(`upload-pack: ${format} is not served here, only sha1`)
  }
  if (command == 'ls-refs') return lsRefs(args, refs)
  if (command == 'fetch') return fetch(args, refs, from, failed)
  return err(`upload-pack: unknown command ${command || '(none)'}`)
}
