// The nightly copy of a linked space's keys (D-529): the platform's door
// answers this machine's link with the space's export, an age file only the
// recovery keys its owners keep can open, and it is kept as `vault.age` beside
// the graph. Nothing here can open it, and neither can the link's token.
//
// The file's own time says when the last copy was made, so a restart fetches
// nothing early and a night missed is made up at the next look. A copy that
// can't be had leaves the last one standing.
import * as io from '@yaks/file/io'
import { type Clock, sleep, system } from '@yaks/fp'
import { LINK } from '@yaks/sandbox/space'
import { reveal, type Vault } from '@yaks/secrets'
import { PLATFORM } from './effects.ts'

/** The file, beside the graph's database. */
export let FILE = 'vault.age'
/** Where the platform answers it. */
export let EXPORT = '/api/machine/export'

let HOUR = 60 * 60_000
let DAY = 24 * HOUR
let ARMOR = '-----BEGIN AGE ENCRYPTED FILE-----'

/** What a config file can set for the copy. */
export type Options = {
  /** the platform this machine is linked at */
  platform?: string
  /** the secret the link's token is kept as (default `YAK_LINK`) */
  link?: string
}

/** What it reads off the host. */
export type Hosting = {
  vault: Vault
  config?: { db?: string }
  report?: (error: unknown) => unknown
}

/** The export a link's token is answered with; nothing while its space has no
 * recovery key to encrypt one to. */
export let fetched = async (
  token: string,
  platform: string = PLATFORM,
  fetching: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<string | undefined> => {
  let r = await fetching(new URL(EXPORT, platform), {
    headers: { [LINK]: token },
    redirect: 'manual',
    signal,
  })
  let text = await r.text()
  if (r.ok && text.startsWith(ARMOR)) return text
  if (r.ok) throw new Error('The platform answered something not an export')
  let error: { code?: string; message?: string } | undefined
  try {
    error = JSON.parse(text).error
  } catch { /* said below, as text */ }
  if (error?.code == 'no_recovery_key') return
  throw new Error(
    `The platform answered ${r.status} for the space's export: ${
      error?.message ?? text.slice(0, 200)
    }`,
  )
}

// Whole or not at all, and only ever its owner's to read. Its time is the
// clock's `at`, which its age is later told by, and not the disk's.
let kept = async (path: string, text: string, at: number) => {
  let temp = `${path}.${crypto.randomUUID()}.tmp`
  try {
    await io.writeTextFile(temp, text, { createNew: true, mode: 0o600 })
    await io.utime(temp, new Date(at), new Date(at))
    await io.rename(temp, path)
  } catch (e) {
    await io.remove(temp).catch(() => {})
    throw e
  }
}

let madeAt = async (path: string): Promise<number> => {
  try {
    return (await io.lstat(path)).mtime?.getTime() ?? 0
  } catch (e) {
    if (io.isNotFound(e)) return 0
    throw e
  }
}

/** Keep the copy a day old at most until the signal aborts, looking each hour.
 * A machine with no link, or whose graph is in memory, keeps none. */
export let nightly = async (
  host: Hosting,
  options: Options,
  signal: AbortSignal,
  { clock = system, fetching = fetch }: {
    clock?: Clock
    fetching?: typeof fetch
  } = {},
): Promise<void> => {
  let db = host.config?.db
  if (!db || db == ':memory:') return
  let path = io.join(io.dirname(db), FILE)
  while (!signal.aborted) {
    try {
      let token = await reveal(host.vault, options.link ?? 'YAK_LINK')
      if (token && clock.now() - await madeAt(path) >= DAY) {
        let text = await fetched(
          token,
          options.platform,
          fetching,
          AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
        )
        if (text) await kept(path, text, clock.now())
      }
    } catch (e) {
      if (signal.aborted) return
      if (host.report) await host.report(e)
      else console.error("Could not copy the space's export", e)
    }
    await sleep(HOUR, signal, clock)
  }
}
