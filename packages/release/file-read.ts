// What an app_files read answers when it names several paths, or none: the
// app's text files, each with its SHA-256, up to READ bytes in all, and every
// path it did not answer with why. An assistant coming back to an app reads
// it in one call, not one call per file (T-124200).
//
// It knows paths and an `open` that says a file's size before its bytes, and
// nothing of where the bytes live: today an app's draft over its release,
// later its git objects (D-124238). So a file past the budget costs its size
// and never its bytes, and the budget bounds what one call holds in memory.
import { mediaTypeOf, mimeOf, type Opened, utf8 } from '@yaks/blob'
import { digest } from '@yaks/graph/sha256'
import { size } from '@yaks/fp'
import type { Image } from '@yaks/tools/value'
import { toBase64 } from '@yaks/fp'
import type { Bytes } from '@yaks/blob/reader'

/** The most bytes of file text one read of several files answers: well
 * inside what a client shows a model of one tool result. One path alone is
 * read whole. */
export let READ = 64 * 1024

export type Read = { path: string; sha: string; size: number; text: string }

/** A path the read did not answer: no file there, a file that is not text,
 * one past what the budget had left, or one larger than any read holds. */
export type Unread = {
  path: string
  why: 'missing' | 'binary' | 'budget' | 'large'
  size?: number
}

export type Perused = { files: Read[]; unread: Unread[] }

// A file whose size fit, read: its text, or why it has none.
let take = async (
  path: string,
  o: Opened,
): Promise<{ read: Read } | Unread> => {
  let bytes = new Uint8Array(await new Response(await o.read()).arrayBuffer())
  if (!utf8(bytes)) return { path, why: 'binary', size: bytes.byteLength }
  return {
    read: {
      path,
      sha: await digest(bytes),
      size: bytes.byteLength,
      text: new TextDecoder().decode(bytes),
    },
  }
}

type Open = (path: string) => Promise<Opened | null>

// The files at these paths, in their order, each as `take` reads it, while
// their sizes fit the budget. One that does not fit is passed over and the
// next tried, so a big file leaves room for the small ones after it. One over
// `most` fits no read.
let fitting = async <T>(
  paths: string[],
  open: Open,
  take: (path: string, o: Opened) => Promise<{ read: T } | Unread>,
  budget: number,
  most = Infinity,
): Promise<{ files: T[]; unread: Unread[] }> => {
  let named = [...new Set(paths)]
  let opened = await Promise.all(named.map(open))
  let left = budget
  let all = await Promise.all(
    named.map((path, i): Unread | Promise<{ read: T } | Unread> => {
      let o = opened[i]
      if (!o) return { path, why: 'missing' }
      if (o.size > most) return { path, why: 'large', size: o.size }
      if (o.size > left) return { path, why: 'budget', size: o.size }
      left -= o.size
      return take(path, o)
    }),
  )
  return {
    files: all.flatMap((r) => 'read' in r ? [r.read] : []),
    unread: all.flatMap((r) => 'why' in r ? [r] : []),
  }
}

/** The text files at these paths, as far as the budget goes. */
export let peruse = (
  paths: string[],
  open: Open,
  budget: number = READ,
): Promise<Perused> => fitting(paths, open, take, budget)

/** The most bytes one base64 read of several files answers. A program reads
 * these, not a model; they stay well inside what an isolate holds while they
 * are encoded and sent. */
export let PACKED: number = 4 * 1024 * 1024

export type Packed = {
  path: string
  sha: string
  size: number
  base64: string
}

/** The files at these paths as their own bytes in base64, each up to `most`,
 * as far as the budget goes. */
export let pack = (
  paths: string[],
  open: Open,
  most: number,
  budget: number = PACKED,
): Promise<{ files: Packed[]; unread: Unread[] }> =>
  fitting(
    paths,
    open,
    async (path, o) => {
      let bytes = new Uint8Array(
        await new Response(await o.read()).arrayBuffer(),
      )
      return {
        read: {
          path,
          sha: await digest(bytes),
          size: bytes.byteLength,
          base64: toBase64(bytes),
        },
      }
    },
    budget,
    most,
  )

// A fence one backtick longer than any run of them in the text, so a file
// holding a fence of its own (a README) stays inside this one.
let fence = (text: string) =>
  '`'.repeat(
    Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)),
  )

let block = ({ path, sha, text }: Read) => {
  let f = fence(text)
  let ext = /\.([a-z0-9]+)$/i.exec(path)?.[1] ?? ''
  return `${path} — sha256 ${sha}\n${f}${ext}\n${text}` +
    `${text.endsWith('\n') || !text ? '' : '\n'}${f}`
}

let named = (unread: Unread[], why: Unread['why']) =>
  unread.filter((u) => u.why == why)

// The answer in words: each file under its path and sha, fenced, then what
// was not read and the version a deploy names as its base. claude.ai's model
// reads only these words, so every fact the value holds is said here too.
export let perusal = ({ files, unread }: Perused, version?: number): string => {
  let gone = named(unread, 'missing')
  let binary = named(unread, 'binary')
  let past = named(unread, 'budget')
  return [
    ...files.length || unread.length ? files.map(block) : ['(no files)'],
    gone.length ? `No file ${gone.map((u) => u.path).join(', ')}.` : '',
    binary.length
      ? `Not text: ${binary.map((u) => u.path).join(', ')} — op: read with ` +
        'path answers one as what it is.'
      : '',
    past.length
      ? `Past the ${size(READ)} one read answers: ${
        past.map((u) => `${u.path} (${size(u.size ?? 0)})`).join(', ')
      } — op: read with paths reads more, and with path reads one whole.`
      : '',
    version
      ? `Live v${version}; app_deploy(base: ${version}) releases edits ` +
        'made over these.'
      : version === 0
      ? 'Nothing is released yet.'
      : '',
  ].filter(Boolean).join('\n')
}

/** The most bytes of an image one read answers as a picture: what a model
 * takes in one image, 5 MB once base64. */
export let SEEN = 3.75 * 1024 * 1024

export type Glanced = {
  text: string
  value: { sha: string; size: number; mediaType: string; content?: string }
  images?: Image[]
}

/**
 * One file, read whole as what it is: text as its text, a picture a model
 * can see as that picture, and any other bytes as their sha, size and media
 * type. Never bytes decoded as text, which no model reads and every later
 * turn of a conversation carries again (T-1577).
 */
export let glance = async (
  path: string,
  bytes: Bytes,
): Promise<Glanced> => {
  let sha = await digest(bytes)
  if (utf8(bytes)) {
    let content = new TextDecoder().decode(bytes)
    let mediaType = mimeOf(path)
    return {
      text: content,
      value: { sha, size: bytes.byteLength, mediaType, content },
    }
  }
  let image = mediaTypeOf(bytes)
  let mediaType = image ?? mimeOf(path)
  let value = { sha, size: bytes.byteLength, mediaType }
  let said = `${path} — ${mediaType}, ${size(bytes.byteLength)}, sha256 ${sha}`
  if (image && bytes.byteLength <= SEEN) {
    return {
      text: `${said}; the picture is beside these words.`,
      value,
      images: [{ data: toBase64(bytes), mime_type: image }],
    }
  }
  return {
    text: `${said}; not text, so its bytes are not answered${
      image ? ` (a picture past the ${size(SEEN)} one read shows)` : ''
    }.`,
    value,
  }
}
