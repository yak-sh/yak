/**
 * How a conversation draws its lines, wherever one is shown: a person's words
 * as a bubble on their side, a reply as formatted text, each tool call as one
 * short line in plain words that opens on what it asked for and what came
 * back, a failure said in words with what went wrong inside a closed
 * "Details", a stop, and the files that came with a line ({@link files}).
 * Drawn with @yaks/ui's `Transcript`, `More`, `Pairs`, `Notice` and
 * `Attachments`, so it bundles for a server, a browser and the iOS shell
 * alike.
 *
 * Each kind of line is a {@link Kind}: a `Conversation.Line` registration
 * (@yaks/render) that matches on the components an entry wears, and draws it.
 * A host with words of its own (a channel's mark, a helper) puts its kinds
 * ahead of {@link kinds} in its own registry; the most specific match draws
 * the entry, and {@link draw} gives it to the next best when a kind passes.
 * What a view draws beside a line, outside its reading column, is a kind
 * registered under `Conversation.Margin` ({@link margin}): a view that loads
 * none draws its lines without one. Which renderers a view loads is the list
 * its registry is defined from. Which entries make a line is `joined`
 * (./lines.ts), which reads no kit.
 *
 * @module
 */

import {
  createElement as h,
  type ReactElement,
  type ReactNode as Node,
  useContext,
} from 'react'
import { progress } from '@yaks/effects/progress'
import { theirs } from './theirs.ts'
import { Host, type Options } from '@yaks/markdown'
import {
  Attachments,
  Body,
  Logo,
  More,
  Notice,
  Pairs,
  StepLabel,
  Transcript,
} from '@yaks/ui/parts'
import { PageMark } from '@yaks/ui/Attachments'
import { Fold } from '@yaks/ux/conversation'
import {
  type Bundle,
  define,
  type Registration,
  type Registry,
  resolve,
} from '@yaks/render'
import { parse as query } from '@yaks/query/core'
import { loadVocab } from '@yaks/vocab/runtime'
import { type Step, stepOf, type Steps } from '@yaks/tools/title'
import { markdown } from '@yaks/ui/prose'

export { besideCall, type Joined, joined } from './joined.ts'
export { NOT_INPUT, theirs } from './theirs.ts'

type Comp = Record<string, unknown>
let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let body = (b?: Bundle) => String(comp(b, 'content')?.body ?? '')

let cut = (text: string, most: number) =>
  text.length > most ? text.slice(0, most) + '…' : text

/** A line as it is drawn: its parts, the words it says when copied where they
 * are not its entries' own (`text`), the kind of row and a step's tone. */
export type Said = {
  node: Node
  text?: string
  /** A step’s short label, without the content it opens. */
  preview?: Node
  /** the glyph the step's words lead with, which says what it did */
  icon?: string
  is?: 'step' | 'notice' | 'theirs'
  tone?: Tone
}

/** A step's tone: under way (`on`) or failed (`no`). */
export type Tone = 'on' | 'no'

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
 * by eid (`ids`, an entity's id such as `T-2`), drawn by {@link called}. */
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

/** What a line is drawn with beside its entry: the result that answered it
 * when it is a call (`joined`), how calls read, what a call's step holds
 * after what it asked for (`under`), what came back of it drawn in place of
 * its result's own words (`came`: the helper a call started, not its id),
 * who works the conversation, as a sentence names them partway through
 * (`who`, "the Operator"), and whether the conversation is `stalled`: a
 * failure the host files to fix and then takes it up again on its own. */
export type Beside = {
  result?: Bundle
  names: Names
  /** Show the action and its outcome without tool arguments or diagnostics. */
  summary?: boolean
  /** What a `summary` step opens on: what it asked for and what came back, as
   * the host draws them. With neither, the step doesn't open. */
  stepDetails?: { asked: Node[]; came: Node[] }
  under?: Node[]
  came?: Node[]
  who?: string
  stalled?: boolean
  /** the words are prose written beside a call (`Joined.working`) */
  working?: boolean
}

/** A kind of line: a `Conversation.Line` registration and what it draws of an
 * entry; `null` where the entry draws nothing, and `undefined` where this kind
 * passes it to the next best match. */
export type Kind<B extends Beside = Beside> = Registration & {
  draw: (b: Bundle, beside: B) => Said | null | undefined
}

/** The view every kind of line is registered under. */
export let LINE = 'Conversation.Line'

/** The view what a line has beside it is registered under: drawn outside
 * its reading column, of the entry the line is put by (an admin's sequence
 * and cost). */
export let MARGIN = 'Conversation.Margin'

// Every kind matches on which components an entry wears and on nothing they
// hold, and a vocabulary reads an undeclared name in a presence test as a
// component: kinds select the same under any vocabulary, so they need none.
let NONE = loadVocab([])

// An entry drawn in a view by the most specific kind registered under it
// that draws it.
let drawn = <B extends Beside>(
  view: string,
  registry: Registry<Kind<B>>,
  b: Bundle,
  beside: B,
): Said | null => {
  let pool = registry
  for (;;) {
    let kind = resolve(pool, b, view, NONE)
    if (!kind) return null
    let said = kind.draw(b, beside)
    if (said !== undefined) return said
    pool = { ...pool, renderers: pool.renderers.filter((k) => k != kind) }
  }
}

/** An entry drawn as its line, by the most specific kind that draws it. */
export let draw = <B extends Beside>(
  registry: Registry<Kind<B>>,
  b: Bundle,
  beside: B,
): Said | null => drawn(LINE, registry, b, beside)

/** What the line an entry is put by has beside it, by the most specific
 * margin kind that draws it; nothing where the registry loads none. */
export let margin = <B extends Beside>(
  registry: Registry<Kind<B>>,
  b: Bundle,
  beside: B,
): Node => drawn(MARGIN, registry, b, beside)?.node ?? null

/** Where the ids in a reader's Markdown open (@yaks/markdown `Host`): `url`,
 * with `{id}` where the id goes, as the reader's own server says; none, and
 * ids stay words. */
export let opening = (url?: string | null): Options =>
  url ? { refs: (id) => url.replaceAll('{id}', encodeURIComponent(id)) } : {}

/** Lines drawn with each eid their prose holds called as `ids` calls it,
 * else as the page's own Host does, else as its short handle; where the page
 * opens an id is the page's. */
export let called = (
  ids: Record<string, string> | undefined,
  node: Node,
): Node => ids && Object.keys(ids).length ? h(Called, { ids }, node) : node

let Called = (
  { ids, children }: { ids: Record<string, string>; children?: Node },
) => {
  let host = useContext(Host)
  let value = { ...host, ids: (eid: string) => ids[eid] ?? host.ids?.(eid) }
  return h(Host.Provider, { value }, children)
}

/** A reply as it was written, in Markdown. */
export let reply = (text: string): ReactElement =>
  h(Transcript.Reply, {}, markdown(text))

/** A person's words, on their side, in Markdown as a reply is. `mark` sits
 * before them: how they came. */
export let yours = (text: string, mark?: Node): ReactElement =>
  h(
    Transcript.Bubble,
    { mod: mark ? 'marked' : undefined },
    mark ?? null,
    markdown(text),
  )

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

/** A file as a conversation draws it, sent or held in a box to send: a
 * picture as itself, any other file as its kind and name, and the picture a
 * page took of itself as the words were sent (`captured`, the page's name)
 * as the browser icon alone (@yaks/ui `PageMark`), which opens it. What differs is given: where
 * its original opens (`href`), a picture's source where that is not it
 * (`src`), and for one held, its `size`, a `note` and how to take it back
 * (`remove`, what its button carries). */
export type Filed = Sent & {
  captured?: string
  href?: string
  src?: string
  /** a picture's size, which its place keeps before it loads */
  width?: number
  height?: number
  size?: number
  note?: string
  remove?: Record<string, unknown>
}

/** Whether a file is the picture a page took of itself (`captured`), which
 * rides in the words' bubble beside how they came rather than among the
 * files sent with them. */
export let paged = (
  { mime, captured }: Pick<Filed, 'mime' | 'captured'>,
): boolean => captured != null && PICTURES.includes(mime ?? '')

/** One file, as `Filed` says. */
export let Filed = (
  { name, mime, captured, href, src, width, height, size, note, remove }: Filed,
): ReactElement => {
  let away = remove
    ? h(Attachments.Remove, { label: `Remove ${name}`, ...remove })
    : null
  let image = h(Attachments.Image, {
    src: src ?? href,
    alt: name,
    loading: 'lazy',
    width,
    height,
  })
  if (paged({ mime, captured })) {
    let target = href ? '_blank' : undefined
    return h(PageMark, { page: captured!, href, src, target }) as ReactElement
  }
  return PICTURES.includes(mime ?? '')
    ? h(
      Attachments.Picture,
      { href, target: href ? '_blank' : undefined },
      image,
      away,
    )
    : h(
      Attachments.File,
      { href },
      h(Attachments.Kind, null, fileKind(name)),
      h(Attachments.Name, null, name),
      size == null ? null : h(Attachments.Size, null, fileSize(size)),
      note ? h(Attachments.Note, null, note) : null,
      away,
    )
}

/** A file opened where it is named, showing what it holds: a picture as
 * itself, words in a frame of their own that loads once it is seen (from its
 * `src`, a page of them, else its `href`), and any
 * other file as itself, which opens it. */
export let Shown = (file: Filed): ReactElement =>
  textual(file.mime) && file.href
    ? h(Attachments.Frame, {
      src: file.src ?? file.href,
      title: file.name,
      loading: 'lazy',
      sandbox: '',
    })
    : h(Attachments, null, h(Filed, file))

/** A file a step read or made, named in a quiet line that opens to what it
 * holds (`Shown`): "Read notes.txt", led by the `icon` word of what it did. */
export let opened = (
  icon: string,
  doing: string,
  file: Filed,
): ReactElement => step(icon, `${doing} ${file.name}`, '', h(Shown, file))

/** The files that came with a line, under it as a chat app shows them: a
 * person's sit at the `end`, on their side. None draws nothing. */
export let files = (sent: Filed[], mod?: 'end'): ReactElement | null =>
  sent.length
    ? h(Attachments, { mod }, sent.map((f, i) => h(Filed, { key: i, ...f })))
    : null

/** The one way a conversation draws anything that opens: a step, by what it
 * did, in words and by the word its icon is drawn for (@yaks/ui `Glyph`),
 * opening on what it holds; `on` while it runs, `no` once it did not work. A
 * fold in a fold is the same fold. Whether it is open is its line's fold
 * state (@yaks/ux `Fold`), which a redrawn line keeps. */
export let step = (
  icon: string,
  name: Node,
  mod: '' | Tone,
  ...inside: Node[]
): ReactElement =>
  h(
    Fold,
    { mod: ['quiet', 'step', mod], summary: h(StepLabel, { icon }, name) },
    ...inside,
  ) as ReactElement

/** A {@link step} whose inside is drawn only once it is opened (@yaks/ux
 * `Disclosure` `lazy`): what a model was told, say, which runs to tens of
 * kilobytes a step and is rarely opened. */
export let lazyStep = (
  icon: string,
  name: Node,
  mod: '' | Tone,
  ...inside: Node[]
): ReactElement =>
  h(
    Fold,
    {
      mod: ['quiet', 'step', mod],
      summary: h(StepLabel, { icon }, name),
      lazy: true,
    },
    ...inside,
  ) as ReactElement

/** A value a tool was given or gave back, the way a person reads it: a list
 * of what it holds under names in words, never its JSON. Bounded in depth,
 * length and count, since a tool can answer with a whole file. */
export let readable = (value: unknown, depth = 0): Node => {
  if (typeof value == 'string' && /^\s*[[{]/.test(value)) {
    try {
      return readable(JSON.parse(value), depth)
    } catch {
      // Words that happen to start with a bracket.
    }
  }
  if (value == null || value === '') {
    return h(More.Value, {}, 'Nothing')
  }
  if (typeof value != 'object') {
    return h(More.Value, {}, cut(String(value), 600))
  }
  if (depth > 2) return h(More.Value, {}, '…')
  // A plain list reads as its lines.
  if (
    value instanceof Array && value.length &&
    value.every((v) => v != null && typeof v != 'object')
  ) {
    let rest = value.length - 12
    return h(
      More.Value,
      {},
      value.slice(0, 12).map((v) => cut(String(v), 600)).join('\n') +
        (rest > 0 ? `\nand ${rest} more` : ''),
    )
  }
  let list = Array.isArray(value)
    ? value.map((v, i) => [String(i + 1), v] as const)
    : Object.entries(value)
  if (!list.length) return h(More.Value, {}, 'Nothing')
  let more = list.length - 12
  return h(
    Pairs,
    { mod: 'nested' },
    list.slice(0, 12).map(([k, v]) =>
      h(
        Pairs.Row,
        {},
        h(
          Pairs.Key,
          {},
          Array.isArray(value)
            ? k
            : k.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase()),
        ),
        h(Pairs.Value, {}, readable(v, depth + 1)),
      )
    ),
    more > 0 ? h(Pairs.Row, {}, h(Pairs.Value, {}, `and ${more} more`)) : null,
  )
}

// An error's own words, laid out to read: JSON indented, after the status a
// provider puts before it ("400 {…}").
let laid = (detail: unknown): string => {
  if (typeof detail != 'string') return JSON.stringify(detail, null, 2)
  let [, head, rest] = detail.match(/^(\d{3} )?\s*([[{][\s\S]*)$/) ?? []
  if (rest == null) return detail
  try {
    return (head ?? '') + JSON.stringify(JSON.parse(rest), null, 2)
  } catch {
    return detail
  }
}

/** The one way a conversation draws an error: what happened and what to do,
 * in words, with what the error said only inside a closed "Details". */
export let trouble = (said: string, detail?: unknown): ReactElement =>
  h(
    Transcript.Error,
    {},
    h(Notice, { mod: 'negative' }, said),
    detail == null || detail === '' ||
      (typeof detail == 'object' && !Object.keys(detail).length)
      ? null
      : step(
        'read',
        'Details',
        '',
        h(Body.Source, { mod: 'detail' }, laid(detail)),
      ),
  )

// Who works the conversation, partway through a sentence and at its start.
let who = (beside: Beside) => beside.who ?? 'the agent'
let Who = (beside: Beside) => who(beside).replace(/^./, (c) => c.toUpperCase())

// A step that did not work: "Tried texting Jeff".
let tried = (doing: string) =>
  'Tried ' + doing.replace(/…$/, '').replace(/^./, (c) => c.toLowerCase())

// A tool call and, once it came back, its answer, which takes the call's
// place: what it asked for, what came back, and what `under` adds between.
let tool = (call: Bundle, beside: Beside): Said => {
  let { result, names, under = [], came } = beside
  let c = comp(call, 'call')!
  let said = names(String(c.to), c.args as Record<string, unknown>)
  let ok = result
    ? !result.refusal && !result.exception && !result.failed
    : null
  let words = ok == null ? said.doing : ok ? said.done : tried(said.doing)
  let name = said.logo === undefined
    ? words
    : h(Logo, { src: said.logo ?? undefined }, words)
  let problem = `This step did not work, so ${who(beside)} went on without it.`
  let part = (label: string, nodes: Node[] = []) =>
    nodes.length ? [h(More.Label, {}, label), ...nodes] : []
  let shown = beside.stepDetails
  let detail = part(
    'What it asked for',
    beside.summary ? shown?.asked : [readable(c.args ?? {})],
  )
  let outcome = ok === false
    ? [
      trouble(
        problem,
        beside.summary
          ? undefined
          : comp(result, 'content')?.body ?? result!.exception ??
            comp(result, 'refusal'),
      ),
    ]
    : came ??
      (ok && !beside.summary
        ? part('What came back', [readable(body(result))])
        : [])
  let returned = came ? [] : part('What came back', shown?.came)
  let inside = [...detail, ...under, ...returned, ...outcome]
  let preview = h(StepLabel, { icon: said.icon }, name)
  return {
    preview,
    icon: said.icon,
    node: inside.length
      ? step(
        said.icon ?? 'tool',
        name,
        ok == null ? 'on' : ok ? '' : 'no',
        ...inside,
      )
      : preview,
    text: ok === false
      ? `${words}\n\n${problem}`
      : beside.summary
      ? words
      : undefined,
    is: 'step',
    ...ok ? {} : { tone: ok == null ? 'on' : 'no' },
  }
}

// Words said in plain words. What a provider or the host said of a failure
// is never a person's to read: it is the host's tracker's (./answer.ts
// `replyOf` says it as `fault`), and the transcript keeps it for agents.
let failure = (said: string): Said => ({ node: trouble(said), text: said })

// A ceiling met (./state.ts `LIMIT`): said in the host's own sentence, which
// is the line's words.
let LIMIT = 'limit'

// Only a stalled conversation has a recorded trigger to resume on a fix.
let unfinished = (beside: Beside, why: string) =>
  failure(
    progress(beside.stalled ? { waiting: true } : { state: 'failed' }, {
      kept: 'Your message is saved.',
      pending: why,
      waiting: why +
        ' The team has been notified. Work will resume once the problem is fixed.',
      failed: why + ' Review the completed steps before asking to continue.',
    }).message,
  )

// A provider's refusal, or the host's own ceiling in its words.
let refused = (b: Bundle, beside: Beside) =>
  comp(b, 'refusal')?.code == LIMIT && body(b)
    ? { node: reply(body(b)) }
    : unfinished(
      beside,
      `${Who(beside)} could not get an answer from the model.`,
    )

let failed = (beside: Beside) =>
  unfinished(beside, `${Who(beside)} stopped before completing the reply.`)

// A model's answer cut off on the way (the provider dropped it, or no longer
// held what it continued from): the turn goes on, or ends on its own line.
let interrupted = (beside: Beside): Said => ({
  node: h(Notice, {}, `${Who(beside)}'s answer was interrupted.`),
})

let stopped = (): Said => ({ node: h(Notice, {}, 'Stopped.') })

/** What a model said of its reasoning: a quiet step among its tool calls,
 * opening on its words, so an answer never appears from nowhere. */
export let thought = (b: Bundle): Said | undefined =>
  body(b).trim()
    ? {
      preview: h(StepLabel, { icon: 'think' }, 'Thought it through'),
      node: step('think', 'Thought it through', '', markdown(body(b))),
      is: 'step',
    }
    : undefined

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

/** A kind drawn by `draw`, matching `match` (a query of which components
 * an entry wears), or any entry where it is empty: a kind of line, or under
 * `view` another place a line is drawn ({@link MARGIN}). */
export let kind = <B extends Beside = Beside>(
  match: string,
  draw: Kind<B>['draw'],
  view = LINE,
): Kind<B> => ({ view, match: match ? query(match) : true, draw })

/** The kinds of line any transcript has: a tool call, a thought, a refusal,
 * a reply, a failure, a stop, and a person's words, which is any entry no
 * other kind draws. A model call cut off on the way (`interrupted`) draws no
 * line of its own: the turn goes on from it, or a line after it says why it
 * ended. */
export let kinds: Registry<Kind> = define<Kind>([
  kind('.call', tool),
  kind('.reasoning', thought),
  kind('.refusal&!result', refused),
  kind('.output&.notice', (_, beside) => interrupted(beside)),
  kind('.output&.exception', (_, beside) => failed(beside)),
  kind('.output&.notice&.failed', (_, beside) => failed(beside)),
  // Words that are only blank space (a model's break between its tool calls)
  // draw nothing: no empty line with a menu between real ones.
  // Prose written beside a call is the turn under way, a step on the way to
  // the reply that answers: one message from a person gets one answer.
  kind('.output', (b, { working }) =>
    !body(b).trim() ? undefined : working
      ? {
        node: h(StepLabel, { icon: 'chat' }, body(b).trim()),
        text: body(b).trim(),
        is: 'step',
      }
      : { node: reply(body(b)) }),
  kind('.failed', (_, beside) => failed(beside)),
  kind('.exception', (_, beside) => failed(beside)),
  kind('.stop', stopped),
  kind('.cancel', stopped),
  kind(
    '',
    (b) => theirs(b) ? { node: yours(words(body(b))), is: 'theirs' } : null,
  ),
])
