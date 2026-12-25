/**
 * What a conversation's lines say, apart from how they are drawn
 * (./conversation.ts): which entries make a line (`joined`), which are a
 * person's own words (`theirs`, `words`), how a tool call reads (`namer`),
 * and what a file that came with a line is (`textual`, `fileKind`). It loads
 * no kit, so a store or a server reads a conversation without its drawing.
 *
 * @module
 */

import type { Options } from '@yaks/markdown'
import { type Step, stepOf, type Steps } from '@yaks/tools/title'

export { besideCall, type Joined, joined } from './joined.ts'
export { NOT_INPUT, theirs } from './theirs.ts'

/** How a call reads to the person, by its tool's eid (`call.to`) and its
 * arguments: what it is doing while it runs and what it did once it answered
 * (@yaks/tools `stepOf`). */
export type Names = (tool: string, args?: Record<string, unknown>) => Called

/** How a call reads, and where the logo of the integration it names is drawn
 * from (@yaks/ui `Logo`): `null` for one with none, which wears the plug, and
 * absent where it names none. */
export type Called = Step & { logo?: string | null }

/** What a call's arguments name an integration by: its `integration`, or the
 * `connection` it attaches. */
export let integrationNamed = (
  args?: Record<string, unknown> | null,
): string | undefined =>
  [args?.integration, args?.connection].find((v): v is string =>
    typeof v == 'string' && !!v
  )

/** What a tool is called, of its `tool` component: its name, title and
 * steps (@yaks/tools `stepOf`). */
export type Named = {
  name?: string
  title?: string
  step?: Steps
  readOnly?: boolean
}

/** What the calls' steps are said from: each tool a call points at
 * (`call.to`) by its eid, as its `tool` component names it, and whom the
 * calls work for; and what the entities the lines' prose names are called,
 * by eid (`ids`, an entity's id such as `T-2`), drawn by `called`
 * (./conversation.ts). */
export type Naming = {
  tools?: Record<string, Named>
  person?: string | null
  ids?: Record<string, string>
  /** where the logo of each integration a call names is drawn from, by what
   * it names it by ({@link integrationNamed}); `null` for one with none */
  logos?: Record<string, string | null>
}

/** How the calls read, from what names them. */
export let namer =
  ({ tools = {}, person, logos = {} }: Naming): Names => (tool, args) => {
    let step = stepOf(
      tools[tool] ?? { title: 'Use a tool' },
      args,
      person ? { person } : undefined,
    )
    let named = integrationNamed(args)
    return named != null && named in logos
      ? { ...step, logo: logos[named] }
      : step
  }

/** Where the ids in a reader's Markdown open (@yaks/markdown `Host`): `url`,
 * with `{id}` where the id goes, as the reader's own server says; none, and
 * ids stay words. */
export let opening = (url?: string | null): Options =>
  url ? { refs: (id) => url.replaceAll('{id}', encodeURIComponent(id)) } : {}

/** A file as a line names it: its name, and its media type where known. */
export type Sent = { name: string; mime?: string }

/** What a person said who sent files and no words. */
export let unsaid = (files: Sent[]): string =>
  'Attached: ' + files.map((f) => f.name).join(', ')

/** The kinds a browser draws as a picture, never a drawing that runs (SVG). */
export let PICTURES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

/** Whether a file is words a browser shows as they are: text, and JSON,
 * XML and YAML. */
export let textual = (mime = ''): boolean =>
  /^text\/|^application\/(json|xml|yaml|x-yaml)$|\+(json|xml)$/.test(mime)

/** A file's kind as a person names it: its extension, else "File". */
export let fileKind = (name: string): string =>
  name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toUpperCase() ?? 'File'

/** A size in bytes as a person reads it. */
export let fileSize = (n: number): string =>
  n < 1000
    ? `${n} B`
    : n < 1e6
    ? `${Math.round(n / 1e3)} KB`
    : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`

/** Whether a file is the picture a page took of itself (`captured`), which
 * rides in the words' bubble beside how they came rather than among the
 * files sent with them. */
export let paged = (
  { mime, captured }: Pick<Sent, 'mime'> & { captured?: string },
): boolean => captured != null && PICTURES.includes(mime ?? '')

/** What a person wrote. A task's first input is the task itself as JSON (its
 * row, and on older sessions its comments): its body is what they wrote. */
export let words = (said: string): string => {
  if (said.startsWith('{')) {
    try {
      let task = JSON.parse(said).task
      let doc = task?.doc ?? task
      if (typeof doc?.body == 'string') return doc.body
    } catch {
      // Not the task: words that happen to start with a brace.
    }
  }
  return said
}
