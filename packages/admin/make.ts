// What an app makes as it is released (push.ts): its `on-release.ts`, run in a
// process of its own for each release, over the files that release sends.
// A module imported into the box's long-running service would stay as it was
// first loaded, and the next release would make its files with the old code;
// a fresh process reads the app's on-release.ts, and the packages it imports, as
// they are now.
//
// The release's files are written to a directory under the repo's .scratch/,
// where its packages resolve, and this file is run there with the app's
// on-release.ts named. The two speak in lines of JSON: the child asks for a file it
// needs ({id, need}) and is answered with its bytes ({id, base64}) or why not
// ({id, error}), and ends with the files it made ({made}) or its failure
// ({error}). A refusal crosses with its code ({error, code}), so a file the app
// does not hold is still a refusal to whoever asked for the release.
import * as fs from '@yaks/file/io'
import { checkout } from './checkout.ts'
import { command } from '@yaks/process/command'
import { CallError } from '@yaks/tools/errors'
import * as systemProcess from '@yaks/process/system'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** A file a make makes: its path among the app's files, and its bytes. */
export type Made = { path: string; bytes: Uint8Array }

/** An app's on-release.ts default export: the files it makes, given the bytes of
 * any file of the app by path. */
export type Make = (have: (path: string) => Promise<Uint8Array>) => Promise<
  Made[]
>

/** A release's file, as push.ts sends it. */
export type Sent = { path: string; content: string } | {
  path: string
  base64: string
}

/** What runs `make` among a release's `files`: the files it made. */
export type Making = (
  make: string,
  files: Sent[],
  have: (path: string) => Promise<Uint8Array>,
) => Promise<Made[]>

type Line = (message: unknown) => Promise<unknown>

/** Bytes as base64. */
export let encodeBase64 = (bytes: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

/** The bytes base64 names. */
export let decodeBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

// Why something failed, as a line carries it, and the error that line names.
let failure = (e: unknown): { error: string; code?: string } =>
  e instanceof CallError
    ? { error: e.message, code: e.code }
    : { error: e instanceof Error ? e.message : String(e) }
let failed = (error: string, code?: string) =>
  code == null ? new Error(error) : new CallError(code, error)

let encoded = (m: unknown) => new TextEncoder().encode(JSON.stringify(m) + '\n')

/** Lines of text from a stream of bytes. */
export let lines = async function* (
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  let rest = '', decoder = new TextDecoder()
  for await (let chunk of stream) {
    let parts = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = parts.pop()!
    yield* parts.filter((p) => p)
  }
  if (rest) yield rest
}

/** The child's side: run `make`, asking for each file it needs. */
export let serve = async (
  make: Make,
  input: AsyncIterable<string>,
  send: Line,
) => {
  let waiting = new Map<number, PromiseWithResolvers<Uint8Array>>()
  let next = 0
  void (async () => {
    for await (let line of input) {
      let { id, base64, error, code } = JSON.parse(line)
      let wait = waiting.get(id)
      waiting.delete(id)
      if (error != null) wait?.reject(failed(error, code))
      else wait?.resolve(decodeBase64(base64))
    }
    for (let wait of waiting.values()) wait.reject(new Error('parent left'))
  })().catch(() => {})
  let have = async (path: string) => {
    let id = next++, wait = Promise.withResolvers<Uint8Array>()
    waiting.set(id, wait)
    await send({ id, need: path })
    return await wait.promise
  }
  try {
    let made = await make(have)
    await send({
      made: made.map((f) => ({ path: f.path, base64: encodeBase64(f.bytes) })),
    })
  } catch (e) {
    // A failure of the make's own code says where; a refusal says what to do.
    await send({
      ...failure(e),
      ...!(e instanceof CallError) && e instanceof Error && e.stack
        ? { error: e.stack }
        : {},
    })
  }
}

/** The parent's side: answer the child's asks from `have` until it says
 * what it made. */
export let drive = async (
  input: AsyncIterable<string>,
  send: Line,
  have: (path: string) => Promise<Uint8Array>,
): Promise<Made[]> => {
  for await (let line of input) {
    let m = JSON.parse(line)
    if (m.need != null) {
      have(m.need).then(
        (bytes) => send({ id: m.id, base64: encodeBase64(bytes) }),
        (e) => send({ id: m.id, ...failure(e) }),
      )
    } else if (m.made) {
      return (m.made as { path: string; base64: string }[])
        .map((f) => ({ path: f.path, bytes: decodeBase64(f.base64) }))
    } else if (m.error != null) {
      throw failed(`on-release.ts: ${m.error}`, m.code)
    }
  }
  throw new Error('on-release.ts ended without saying what it made')
}

// The checkout this code came from, not the private copy a long-lived service
// runs (@yaks/cli runtime), which keeps the packages as the service started:
// its deno.json, its .scratch/ where a release's files see its packages, and
// this file as it is there.
let ROOT = checkout
let SELF = join(ROOT, 'packages/admin/make.ts')

/** Run `make` (an app's on-release.ts path among `files`) in a new Deno process,
 * over `files` written out as they are released. */
export let making: Making = async (make, files, have) => {
  await fs.mkdir(join(ROOT, '.scratch'), { recursive: true })
  let dir = await fs.makeTempDir({
    dir: join(ROOT, '.scratch'),
    prefix: 'make-',
  })
  try {
    for (let f of files) {
      let to = join(dir, f.path)
      await fs.mkdir(dirname(to), { recursive: true })
      await fs.writeFile(
        to,
        'content' in f
          ? new TextEncoder().encode(f.content)
          : decodeBase64(f.base64),
      )
    }
    let child = command(systemProcess.execPath(), {
      args: [
        'run',
        '-q',
        '-A',
        '--no-lock',
        '--config',
        join(ROOT, 'deno.json'),
        '--node-modules-dir=manual',
        SELF,
        join(dir, make),
      ],
      stdin: 'piped',
      stdout: 'piped',
      stderr: 'inherit',
    }).spawn()
    let writer = child.stdin.getWriter()
    let send: Line = (m) => writer.write(encoded(m))
    try {
      return await drive(lines(child.stdout), send, have)
    } finally {
      await writer.close().catch(() => {})
      await child.status
    }
  } finally {
    await fs.remove(dir, { recursive: true })
  }
}

if (import.meta.main) {
  let make = (await import(pathToFileURL(systemProcess.args[0]).href))
    .default as Make
  await serve(
    make,
    lines(systemProcess.stdin.readable),
    (m) => systemProcess.stdout.write(encoded(m)),
  )
  systemProcess.exit(0)
}
