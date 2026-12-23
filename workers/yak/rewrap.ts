// The platform's wrapper on every app's worker, kept current (T-123111).
//
// An app's worker goes up wearing the platform's wrapper (dispatch.ts
// `shim`): the platform's code, not the app's, and what hands the app its
// doors. It is uploaded inside each script, so a release that changed it
// reached an app only when that app next deployed, and a kept release that a
// rollback puts back never. This pass closes that. Every script in the
// namespace not tagged with this release's `WRAP` has its wrapper replaced
// through Cloudflare's script upload. Its settings go back unchanged but for
// the platform's limits (`uploadLimits`), and its bindings are inherited by
// name, except the kernel service binding apps once held. The wrapper and removal land in one upload; secrets stay unread
// (https://developers.cloudflare.com/api/resources/workers_for_platforms/subresources/dispatch/subresources/namespaces/subresources/scripts/methods/update/).
// The app's own modules go back byte for byte and typed as they were sent,
// tagged in that same upload.
// The directory runs it at each release and daily after (facets/wrap-*.ts),
// so a script an older kernel uploaded while a release rolled out is caught
// by the next pass.
//
// The one race is an app deploy uploading the same script between this pass
// reading it and writing it back, which would put the app's previous modules
// back under its new release. A deploy uploads wearing `WRAP` already, so the
// tag is read again just before the write, and a script wearing it is left
// alone.
import { answered } from '@yaks/cloudflare/api'
import {
  ESM,
  type Module,
  moduleType,
  sent,
} from '@yaks/cloudflare/app-scripts'
import { shim, WRAP, wrapping } from '@yaks/platform/app-worker-shim'
import { observability, WRAPPER } from '@yaks/platform/app-worker-config'
import { uploadLimits } from '@yaks/platform/app-worker'
import { Unavailable } from '@yaks/cloudflare/api'
import { defect } from '@yaks/workerd/defects'
import { type Env } from './env.ts'
import { hasAppAccount } from '@yaks/cloudflare/app-scripts'
import type { Bundle } from '@yaks/graph'
import { sleep } from '@yaks/fp'
import { retirementExports } from '@yaks/platform/app-migrations'

/** The directory's wrap row, and the daily pass it is seeded with. */
export let ROW = 'yak-wrap'
export let DAILY = '10 5 * * *'

/** The write that brings the wrap pass forward to `now`, for the wrap row as
 * the directory holds it: none where someone paused it (an explicit
 * `at: null`) or it is not there. */
export let forward = (
  row: Bundle | undefined,
  now: number,
): Bundle[] =>
  (row?.wake as { at?: string | null } | undefined)?.at
    ? [{ entity: { eid: ROW }, wake: { at: new Date(now).toISOString() } }]
    : []

let ENC = new TextEncoder()
let DEC = new TextDecoder()

// What the platform uploads a value module as: a JSON or text file imported
// with its type goes up as `export default` its value (@yaks/esbuild/link
// `serverUpload`), under the file's own name.
let VALUE = ENC.encode('export default ')

/** The modules a wrapper older than its `TYPED` line never recorded: each
 * whose name types it as anything but an ES module, and whose bytes are a
 * value module's. Sent back typed by its name, a JSON value's default was an
 * ArrayBuffer, and an app reading it as it loaded threw. */
export let values = (modules: Module[]): Record<string, string> =>
  Object.fromEntries(
    modules.flatMap((m) =>
      moduleType(m.name) != ESM &&
        VALUE.every((b, i) => m.bytes[i] == b)
        ? [[m.name, ESM]]
        : []
    ),
  )

// Where `needle` first occurs in `bytes` at or after `from`, or -1.
let find = (bytes: Uint8Array, needle: Uint8Array, from: number) => {
  let last = bytes.length - needle.length
  for (let i = bytes.indexOf(needle[0], from); i >= 0 && i <= last;) {
    let j = 1
    while (j < needle.length && bytes[i + j] == needle[j]) j++
    if (j == needle.length) return i
    i = bytes.indexOf(needle[0], i + 1)
  }
  return -1
}

/** The named parts of a multipart body, as bytes. Cloudflare's content door
 * names its parts without filenames, which `Response.formData()` reads as
 * text, and a module may be wasm. */
export let parts = (
  body: Uint8Array<ArrayBuffer>,
  boundary: string,
): Module[] => {
  let delim = ENC.encode(`--${boundary}`)
  let gap = ENC.encode('\r\n\r\n')
  let out: Module[] = []
  for (let at = find(body, delim, 0); at >= 0;) {
    let head = at + delim.length
    // `--` after a delimiter closes the body.
    if (body[head] == 0x2d && body[head + 1] == 0x2d) break
    let start = find(body, gap, head)
    let next = start < 0 ? -1 : find(body, delim, start)
    if (next < 0) break
    let said = DEC.decode(body.subarray(head, start))
    let name = /name="([^"]*)"/.exec(said)?.[1]
    // A part keeps the type it says, where it says one.
    let type = /^content-type:\s*([^\r\n;]+)/im.exec(said)?.[1].trim()
    // The CRLF before the next delimiter belongs to it, not to the part.
    if (name) {
      out.push({
        name,
        bytes: body.slice(start + gap.length, next - 2),
        ...type ? { type } : {},
      })
    }
    at = next
  }
  return out
}

// The script's modules as Cloudflare holds them.
export let held = async (
  env: Env,
  name: string,
  wait: (ms: number) => Promise<void>,
) => {
  let r = await sent(env, `/${name}/content`, {}, wait)
  if (!r.ok) return await answered(r) as never
  let type = r.headers.get('content-type') ?? ''
  let boundary = /boundary="?([^";]+)"?/.exec(type)?.[1]
  if (!boundary) throw new Error(`cloudflare: ${name}'s content is ${type}`)
  return parts(new Uint8Array(await r.arrayBuffer()), boundary)
}

export let tags = async (
  env: Env,
  name: string,
  wait: (ms: number) => Promise<void>,
) =>
  (await answered(await sent(env, `/${name}/tags`, {}, wait)) ?? []) as string[]

type Settings = Record<string, unknown> & {
  bindings?: { name: string }[]
  observability?: Parameters<typeof observability>[0]
}

// `inherit` keeps the binding itself, including secret values and provisioned
// namespaces, without reading or reconstructing it. The settings response's
// reconciliation report is read-only, and tags are read again before upload.
export let retained = (held: Settings) => {
  let {
    bindings = [],
    exports_reconciliation: _report,
    tags: _tags,
    ...settings
  } = held
  return {
    ...settings,
    bindings: bindings.filter((b) => b.name != 'KERNEL').map(({ name }) => ({
      name,
      type: 'inherit',
    })),
    keep_assets: true,
  }
}

/** One script's wrapper made this release's: true when it was rewrapped,
 * false when it is not a script the platform wrapped or a deploy has just
 * uploaded it new. */
export let rewrap = async (
  env: Env,
  name: string,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<boolean> => {
  let modules = await held(env, name, wait)
  let entry = modules.find((m) => m.name == WRAPPER)
  let was = entry && wrapping(DEC.decode(entry.bytes))
  if (!was) return false
  let settings = await answered(
    await sent(env, `/${name}/settings`, {}, wait),
  ) as Settings
  let worn = await tags(env, name, wait)
  if (worn.includes(WRAP)) return false
  let body = new FormData()
  let part = (
    name: string,
    bytes: string | Uint8Array<ArrayBuffer>,
    type = moduleType(name),
  ) => body.append(name, new Blob([bytes], { type }), name)
  body.append(
    'metadata',
    new Blob([JSON.stringify({
      ...retained(settings),
      main_module: WRAPPER,
      limits: uploadLimits,
      observability: observability(settings.observability),
      tags: [...worn.filter((t) => !t.startsWith('wrap-')), WRAP],
    })], {
      type: 'application/json',
    }),
  )
  let archives = DEC.decode(entry!.bytes).match(/YakRetired_[0-9a-f]{64}/g) ??
    []
  let typed = was.typed ?? values(modules)
  part(
    WRAPPER,
    shim(was.main, was.tunneled, was.ai, typed) +
      retirementExports([...new Set(archives)]),
  )
  // The content door names each part without its type, so a module goes back
  // as the wrapper recorded it, else as its name says: a compiled `worker.ts`
  // sent back untyped was a data module, and its `fetch` was gone.
  for (let m of modules) {
    if (m.name != WRAPPER) part(m.name, m.bytes, m.type ?? typed[m.name])
  }
  await answered(
    await sent(env, `/${name}`, { method: 'PUT', body }, wait),
  )
  return true
}

// How many scripts one pass rewraps: four account calls each keeps a pass
// well inside an invocation's subrequests, and a pass that leaves some asks to
// run again (`left`).
export let MOST = 100

/** Every script in the namespace not wearing this release's wrapper,
 * rewrapped, up to {@link MOST} a pass. A script that fails is left for the
 * next pass; the others go on. Cloudflare refusing an upload is reported: the
 * upload is the platform's own, so its 400 is our fault and not a caller's.
 * Cloudflare failing on its own side through every resend
 * (@yaks/cloudflare/api `Unavailable`) is an outage, not a fault: the pass
 * hands it back as `unanswered`, and its job (jobs.ts `wrap`) throws it to
 * the wake's streak, which reports it once it lasts (wake.ts `STUCK`). */
export let rewrapped = async (
  env: Env,
  most = MOST,
  wait: (ms: number) => Promise<void> = sleep,
) => {
  if (!hasAppAccount(env)) return { rewrapped: 0, failed: 0, left: 0 }
  let stale = (await answered(
    await sent(env, `?tags=${WRAP}:no`, {}, wait),
  ) ?? []) as { id: string }[]
  let done = 0
  let failed = 0
  let unanswered: Unavailable | undefined
  for (let { id } of stale.slice(0, most)) {
    try {
      if (await rewrap(env, id, wait)) done++
    } catch (e) {
      failed++
      if (e instanceof Unavailable) unanswered = e
      else defect(e, { request: 'rewrap', script: id })
    }
  }
  let left = Math.max(0, stale.length - most)
  return { rewrapped: done, failed, left, ...unanswered ? { unanswered } : {} }
}
