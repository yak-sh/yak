import type { Objects } from '@yaks/blob'
import type { Runs } from '@yaks/graph/tools'
import { argsOf } from '@yaks/graph/call'
import { integerIn, refuse, SAFE_POSITIVE, text } from '@yaks/tools/arguments'
import { saying } from '@yaks/tools/value'
import type { Props, Sheet } from './csv.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import {
  type Applying,
  asked,
  loaded,
  loadParts,
  parts,
  span,
  type Text,
} from './seed.ts'
import { noFile, own } from '@yaks/platform/versions'

/** The draft files and the app store a caller is allowed to write. */
export type LoadAt = {
  app: App
  space: Space
  draft: (id: string | null) => Promise<{
    view: Objects
    root: string
    files: Record<string, unknown>
  }>
  words: () => Promise<{
    own: Record<string, Props>
    core: Record<string, Props>
    help: string
  }>
  apply: () => Promise<Applying>
}

export type Loading = {
  loadAt: (args: Record<string, unknown>) => Promise<LoadAt>
}

let decoder = new TextDecoder()

/** Read only the data files the caller named, not unrelated app assets. */
export let texts = (
  blobs: Objects,
  prefix: string,
  paths: string[],
): Promise<Text[]> =>
  Promise.all(paths.map(async (path) => ({
    path,
    text: decoder.decode(await blobs.get(prefix + path)),
  })))

let mapping = (v: unknown): Record<string, string> | undefined => {
  if (v == null) return undefined
  if (typeof v != 'object' || Array.isArray(v)) {
    throw refuse('arguments', 'map: {"Serves how many": "serves"}')
  }
  return Object.fromEntries(
    Object.entries(v).map(([header, prop]) => [
      header,
      text(prop, `map[${JSON.stringify(header)}]`),
    ]),
  )
}

let sheetOf = async (
  at: LoadAt,
  as: string,
  map?: Record<string, string>,
): Promise<Sheet> => {
  let { own, core, help } = await at.words()
  let words = { ...core, ...own }
  if (!(as in words)) {
    throw refuse(
      'arguments',
      `as: ${as} is not a component — this app declares ${
        Object.keys(own).sort().join(', ') || 'none yet'
      }, and the platform declares doc, task, comment, …${help}`,
    )
  }
  return { as, props: words[as], map }
}

/** Import a file from the caller's draft into its store, one batch per part. */
export let loading = (reach: Loading): Runs[string] => async (call) => {
  let args = argsOf(call)
  let at = await reach.loadAt(args)
  let { space, app } = at
  let path = text(args.path, 'path')
  let from = args.part == null ? 1 : Number(args.part)
  if (!integerIn(from, SAFE_POSITIVE)) {
    throw refuse('arguments', `part: ${args.part} — a whole number from 1`)
  }
  let draft = await at.draft(
    args.draft == null ? null : text(args.draft, 'draft'),
  )
  let names = own(Object.keys(draft.files))
  let files = await texts(
    draft.view,
    `${draft.root}/`,
    names.filter((p) => asked(path, p)),
  )
  if (!files.length) throw refuse('missing', noFile(path, names, app.slug))
  let cut = parts(
    loaded(
      files,
      args.as == null
        ? undefined
        : await sheetOf(at, text(args.as, 'as'), mapping(args.map)),
    ),
  )
  if (from > Math.max(cut.length, 1)) {
    throw refuse(
      'arguments',
      `part: ${from} — ${path} is ${cut.length} part${
        cut.length == 1 ? '' : 's'
      }`,
    )
  }
  let { wrote, last } = await loadParts(cut, from, await at.apply())
  let used = [...new Set(wrote.map((s) => s.file))]
  let of = cut.length < 2
    ? ''
    : last < cut.length
    ? ` — ${span(from, last)} of ${cut.length}; part: ${last + 1} goes on`
    : from == 1
    ? `, in ${cut.length} parts`
    : ` — ${span(from, last)} of ${cut.length}, the rest of it`
  return saying(
    `loaded ${wrote.length} ${
      wrote.length == 1 ? 'entity' : 'entities'
    } into ${space.slug}/${app.slug} from ${
      used.length > 6
        ? `${used.length} files under ${path}`
        : used.join(', ') || path
    }${of}`,
  )
}
