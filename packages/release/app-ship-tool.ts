import { holding as heldUpTo, mimeOf, PIECE, type Put } from '@yaks/blob'
import { groupBy, size } from '@yaks/fp'
import type { Comp } from '@yaks/graph'
import { refuse, text } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { clock } from '@yaks/workerd/timing'
import type { Answer, AppWork } from './app-tools.ts'
import type { Space } from '@yaks/platform/directory-types'
import { draftArg, landedIn, pinning, wrotePinned } from './draft-files.ts'
import { appUrl } from '@yaks/platform/host'
import { appFolder, landed, listing, sandboxPath } from '@yaks/sandbox/ship'
import type { AppAt, Reach } from '@yaks/platform/tool-reach'
import type { Opened } from '@yaks/sandbox/workbench'
import { refusal } from '@yaks/blob/tools'
import { anew, type Change, draftsOf, shipping } from './written.ts'

/** The space's sandbox, as a host lends it to a tool that copies out of it. */
export type Sandboxed = {
  /** wake it for `body`, on the space's budget */
  open: <T>(space: Space, body: (box: Opened) => Promise<T>) => Promise<T>
  /** run the caller's own command, whose time is not the tool's */
  ran: <T>(work: () => Promise<T>) => Promise<T>
  /** says what a call still running is doing now */
  doing?: (step: string) => void
}

let list = (v: unknown, what: string) =>
  v == null ? [] : (Array.isArray(v) ? v : [v]).map((one) => text(one, what))

// Above the former SDK whole-file ceiling, ship puts data in the app's store.
let SHIP_DRAFT_LIMIT = 32 * 1024 * 1024

// A picture cut short in the sandbox is most often one a command is still
// writing: a shell call can be left running while its caller goes on to ship.
let unfinished = () =>
  'A sandbox command may still be writing it: once that command has ' +
  'finished, ship it again. If none is running, make the file again'

// Keep a file too large for a draft among the app's uploads.
let shipBlob = async (
  reach: Pick<Reach, 'address'>,
  { space, app, uploads }: AppAt,
) => {
  let keep = await uploads()
  return async (bytes: Put, path: string) => {
    try {
      let file = await keep(bytes, {
        mime: mimeOf(path),
        name: path.split('/').at(-1)!,
      })
      return {
        url: `${reach.address(space, app)}api/blob/${file.path}`,
        eid: file.sha,
        bytes: file.bytes,
      }
    } catch (error) {
      throw refusal(error, path)
    }
  }
}

/** Copy files the sandbox built into an app's draft. */
export let ship = async (
  reach: Reach,
  { making, sandbox, site }: AppWork,
  args: Comp,
): Promise<Answer> => {
  let at = await reach.app(args, true)
  let { space, app, who } = at
  let asked = list(args.paths, 'paths').map(sandboxPath)
  if (!asked.length) {
    throw refuse('arguments', 'paths: at least one file to copy in')
  }
  let into = args.into == null ? '' : appFolder(text(args.into, 'into'))
  let replace = args.replace === true
  if (replace && !into) {
    throw refuse(
      'arguments',
      'replace: needs into, the folder of the app the build replaces',
    )
  }
  let host = await making.release()
  let c = host.clock ?? clock()
  let named = anew(draftArg(args), making.call)
  let target = await shipping(
    host.directory,
    app,
    await draftsOf(host.directory, app),
    who,
    named,
  )
  let drafting = await making.drafting()
  let { files, blobs } = await sandbox.open(
    space,
    async ({ provider, ref }) => {
      sandbox.doing?.('the sandbox is exporting files')
      // One listing expands every glob and walks every folder at once, so
      // a whole build costs one command rather than one per path.
      let found = await provider.exec(ref, listing(asked))
      let landings = landed(asked, found.stdout, into)
      if (!landings.length) {
        throw refuse(
          'missing',
          refusalWords(
            `nothing in the sandbox matches ${asked.join(', ')} — `,
            commandRef('sandbox_shell'),
            ' `ls` to see what the commands left',
          ),
        )
      }
      let pins = pinning(drafting.raw, PIECE, true, unfinished)
      let files: Change[] = []
      let blobs = []
      let upload: ReturnType<typeof shipBlob> | undefined
      // A file two paths both named is read once and lands at each.
      for (let [from, to] of groupBy(landings, (l) => l.from)) {
        let bytes = await provider.open(ref, from)
        let path = to[0].to
        try {
          if (bytes.size > SHIP_DRAFT_LIMIT) {
            let put = await (upload ??= shipBlob(reach, at))
            let blob = await put(bytes, path)
            blobs.push(...to.map(({ to: path }) => ({ path, ...blob })))
          } else {
            let held = await heldUpTo(bytes, SHIP_DRAFT_LIMIT)
            if (!(held instanceof Uint8Array)) {
              await held.stream.cancel()
              throw new Error(`sandbox file grew during export: ${from}`)
            }
            if (held.byteLength != bytes.size) {
              throw new Error(
                `sandbox file changed length during export: ${from}`,
              )
            }
            let pinned = await pins.pin({ path, bytes: held })
            files.push(...to.map(({ to: path }) => ({ ...pinned, path })))
          }
        } finally {
          if (!bytes.stream.locked) {
            await bytes.stream.cancel().catch(
              () => {},
            )
          }
        }
      }
      await pins.pinned()
      return { files, blobs }
    },
  )
  let kept = blobs.map(({ path, bytes, url }) =>
    `${path} (${size(bytes)}) → ${url}`
  )
  let stored = kept.length
    ? `Stored in the app's blob storage (over 32 MiB): ${kept.join(', ')}.`
    : ''
  if (!files.length && !replace) {
    return {
      text: stored,
      value: { draft: target?.eid ?? null, blobs },
      space,
    }
  }
  sandbox.doing?.('the files are being staged in the app draft')
  let { paths, already, draft, drafts, gone } = await wrotePinned(
    drafting,
    space,
    app,
    who,
    files,
    c,
    target?.eid ?? named,
    replace ? into : undefined,
  )
  // A ship cut off and sent again puts up only what had not landed, and
  // says so.
  return {
    text:
      `shipped ${paths.length} ${paths.length == 1 ? 'file' : 'files'} → ${
        appUrl(space, app, site)
      }: ${paths.join(', ')}${
        already.length
          ? `; ${already.length} of them the draft already held as built, ` +
            `so they did not go up again: ${already.join(', ')}`
          : ''
      }${
        gone.length
          ? `; deleted ${gone.length} the build no longer makes: ${
            gone.join(', ')
          }`
          : ''
      }; staged for app_deploy` + landedIn(app, who, draft, drafts) +
      (stored ? `\n${stored}` : ''),
    value: { draft, ...blobs.length ? { blobs } : {} },
    space,
  }
}
