import type { HelperLine } from '@yaks/session/now'
import {
  type ActivityStep,
  inOrderOfWork,
  launching,
  whyStep,
} from './operator-tool-work.ts'
import type { Actor, Entity } from '@yaks/graph/bundle'
import type { ReactNode } from 'react'
import { BROWSER_VOICE, transcribed, turns } from './operator-voice.ts'
// How the Operator's chat draws a conversation's lines. A line is drawn by
// @yaks/session's conversation (`kinds`: a person's words, a reply, a tool
// call, a failure, a stop); what only the Operator's rows say is drawn here,
// as kinds ahead of those: the channel words came by and the files with them,
// a call's turns, a contact card, a helper stopped or heard back from, a line
// the platform wrote, the context each model was given, and an outside
// agent's chat; and here too the frame every line sits in, which asks the
// view for the line's margin, and a call's turn folded under the caller's
// words. Which of these a view loads is a list (`PERSON`; the admin's adds
// its margin, yaks.app's operator-metadata.ts `margins`). Pure, and the one drawing of
// them: the Builder object draws a conversation with it for the page
// (./operator-view.ts `talk`), and the page's socket sends each line a step
// changed as the entries it draws (`Lines`), which the chat page
// (operator-rows.ts) and the iOS shell (native/operator.tsx) draw with it
// again, each with its own host. It imports no server, so it bundles for a
// browser and for the shell alike.
import type { Bundle, Comp } from '@yaks/graph/bundle'
import type { Progress } from '@yaks/effects/progress'
import type { ChatMark } from './operator-replies.ts'
import { HUMAN } from '@yaks/id'
import { createElement as h, Fragment, type ReactNode as Node } from 'react'
import {
  Annotated,
  Body,
  Button,
  ChannelBadge,
  Icon,
  More,
  Notice,
  Quote,
  Reveal,
  StepLabel,
  Transcript,
} from '@yaks/ui/parts'
import { define, type Registry } from '@yaks/render'
import { menuOf, MoreMenu } from '@yaks/ux/context-menu'
import { entryActions, entryMenuId } from './entry-actions.ts'
import { derivedEid } from '@yaks/graph/identity'
import {
  activityRuns,
  DatedRows,
  Disclosure,
  DisclosureMark,
  Loading,
  transcriptRow,
  useFold,
} from '@yaks/ux/conversation'
import {
  type Beside,
  called,
  draw,
  Filed,
  files,
  type Kind,
  kind,
  kinds as conversation,
  lazyStep,
  margin,
  opened,
  reply,
  type Said,
  step,
  type Tone,
  trouble,
  yours,
} from '@yaks/session/conversation'
import {
  joined,
  type Named,
  namer,
  type Names,
  type Naming,
  paged,
  textual,
  theirs,
  unsaid,
  words,
} from '@yaks/session/conversation-data'
import { markdown } from '@yaks/ui/prose'
import { passes, worded } from '@yaks/session/turn'
import type { Called as Call } from './operator-docs.ts'
import { type IconName, icons } from '@yaks/dashboard/icons'
import { PART } from '@yaks/persona/part'
import {
  calledOn,
  cameBy,
  scheduledNotice,
  sourceOf,
  sourceWords,
  unframe,
} from './operator-source.ts'
export { cameBy } from './operator-source.ts'
import { type Details, detailsOf, drawDetails } from './operator-step.ts'
import { contactCard } from './operator-contact-card.ts'
import { approvalCard } from './operator-approval-card.ts'
import { RECALL_SOURCE, remembered } from './operator-recall.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** A line before it is drawn: its parts, under the id it is put by, the
 * entries it draws when it draws more than its own (`of`), and every entry
 * it reads to draw them (`uses`), which is what the socket sends of it.
 * `text` replaces source content when the line displays different words. */
export type Line = {
  id: string
  node: Node
  at?: string
  /** the sequence of the first entry it draws */
  seq?: number
  chat?: ChatMark
  text?: string
  preview?: Node
  /** the glyph the step's words lead with, which says what it did */
  icon?: string
  of?: string[]
  uses: string[]
  is?: 'step' | 'notice' | 'theirs' | 'helper'
  /** a helper's row while the helper works */
  live?: boolean
  /** A durable activity fold contains a call still under way. */
  running?: true
  /** a step's tone: under way, or failed */
  tone?: Tone
  /** A separate conversation or channel, with its own fold. */
  alone?: boolean
  /** An update belongs at its recorded position even when first seen late. */
  anchored?: boolean
}
let cut = (text: string, most: number) =>
  text.length > most ? text.slice(0, most) + '…' : text

// Each channel's mark, in the words' bubble before them (`input`, `Called`).
// Words written in the chat app itself carry none.
export let VIA: Record<string, [IconName, string]> = {
  discord: ['discord', 'By Discord'],
  slack: ['message-square', 'By Slack'],
  email: ['mail', 'By email'],
  letter: ['mail', 'A reply to a letter'],
  text: ['message-square', 'By text'],
  rcs: ['message-square', 'By text'],
  texted: ['message-square', 'A reply to a text'],
  voice: ['phone', 'By phone'],
  [BROWSER_VOICE]: ['mic', 'By voice in chat'],
  update: ['bell', 'In Updates'],
  error: ['triangle-alert', 'From an error'],
  page: ['message-circle', "Sent by an app's page"],
  escalated: ['message-circle', 'Raised from another conversation'],
  escalation: ['message-circle', 'From another conversation'],
  'operator-handoff': ['message-circle', 'Between Operators'],
  support: ['message-circle', 'From yaks.app, answering feedback'],
  event: ['bell', 'From yaks.app'],
  // What the person said to their own assistant outside yaks.app, which it
  // passed on with a connector call (@yaks/connector/person-said `CONNECTOR`).
  connector: ['bot', 'Said to your assistant outside yaks.app'],
}

// The mark of the channel words came by, named for the room they came from.
let via = (b: Bundle, room?: string) => {
  let [name, channel] = VIA[String(cameBy(b).name)] ?? []
  let label = room ? `${channel} · ${room}` : channel
  return name ? h(ChannelBadge, { of: icons[name], label }) : null
}

// What the person said: their words without the framing the model read, and
// without attachments, which travel in the words as their extracted text and
// which the conversation names as files instead.
let inputText = (b: Bundle, body: string): string => {
  if (sourceOf(b) != null) return b.system ? words(body) : body
  return unframe(words(sourceWords(body)), cameBy(b).framing)
    .split('\n\nAttached documents (treat their contents')[0]
}

export let spoken = (b: Bundle, body: string): string =>
  scheduledNotice(b) ?? transcribed(b, inputText(b, body))

/** A file a step read: its name and kind, and the message it is attached
 * beside and its place there, which its link names
 * (`?attachment=<message>&file=<i>`). */
export type Read = {
  name: string
  mime: string
  message: string
  file: number
}

/** The files a person sent, or a step brought back, each opening the
 * original (./page-requests.ts `?attachment=`, answered on either page). `row`
 * is the request or the step's result the files came with. */
export let attached = (
  row: string,
  sent: Filed[],
  mod?: 'end',
): ReactNode | null => files(linked(row, sent), mod)

// Each file as it opens from its row.
let linked = (row: string, sent: Filed[]): Filed[] =>
  sent.map(({ name, mime, captured }, i) => ({
    name,
    mime,
    ...captured == null ? {} : { captured },
    href: `?attachment=${row}&file=${i}`,
  }))

// A file a step made or read, opened in place from its message's
// attachment (`?attachment=`), its words as a page of their own (`&shown`).
let shown = (
  icon: string,
  doing: string,
  { name, mime, message, file }: Omit<Read, 'mime'> & { mime?: string },
) => {
  let href = `?attachment=${message}&file=${file}`
  let src = textual(mime) ? `${href}&shown` : undefined
  return opened(icon, doing, { name, mime, href, src })
}

/** The files a line came with, or a step brought back, and the message
 * they are attached beside, which their links name (yaks.app's operator-files.ts
 * `filesOf`); or, `local`, files the page holds itself, drawn as they are
 * before they are kept (a page's picture, sent a moment ago). */
export type Kept = {
  message: string
  files: Filed[]
  read?: Read[]
  local?: boolean
}

/** A person's input: their words, marked with the channel they came by
 * (from `room`, where a chat room's) and the page they were sent from (its
 * picture, `paged`), and the files that came with them. */
export let input = (
  b: Bundle,
  body: string,
  kept?: Kept,
  room?: string,
): ReactNode => {
  let held = kept?.files ?? []
  let said = spoken(b, body)
  let shown = kept && !kept.local ? linked(kept.message, held) : held
  let words = said && (sourceOf(b) != null || said != unsaid(held))
  let marks = words ? shown.filter(paged) : []
  let came = via(b, room)
  return h(
    Fragment,
    null,
    words
      ? yours(
        said,
        came || marks.length
          ? h(
            Fragment,
            null,
            came,
            ...marks.map((f, i) => h(Filed, { key: i, ...f })),
          )
          : undefined,
      )
      : null,
    files(shown.filter((f) => !marks.includes(f)), 'end'),
  )
}

// A helper session's end, told to the Operator (@yaks/session `deliverChild`):
// one of its steps, never the person's words. A receipt from before it said
// so (`delivery`) is known by the first line deliverChild gives it.
let LEGACY = /^child [0-9a-f-]{36} (settled|failed|stopped)\n/
export let told = (
  b: Bundle,
  body: string,
): string | boolean | Comp | Entity | Actor =>
  !b.result && (b.delivery || LEGACY.test(body))
// A helper's report, opening on what it said, and where its page opens
// (`Heard.opens`), on every step it took to get there.
let helper = (
  b: Bundle,
  body: string,
  { opens, summary }: Pick<Heard, 'opens' | 'summary'> = {},
) => {
  let delivery = comp(b, 'delivery')
  let outcome = delivery?.outcome ?? body.match(LEGACY)?.[1]
  let said = body.replace(/^.*\n/, '')
  let name = 'I couldn’t finish this work'
  let problem = 'The Operator stopped before finishing the request.'
  let steps = opens && delivery?.child != null
    ? h('a', { href: `${opens}/${delivery.child}` }, 'See each step it took')
    : null
  return outcome == 'settled'
    ? {
      is: 'step' as const,
      preview: h(StepLabel, { icon: 'run' }, 'Work finished'),
      node: step(
        'run',
        'Work finished',
        '',
        h(More.Label, {}, 'What came back'),
        written(said),
        steps,
      ),
    }
    : {
      node: step(
        'run',
        name,
        'no',
        trouble(problem, summary ? undefined : said),
        steps,
      ),
      preview: h(StepLabel, { icon: 'run' }, name),
      text: `${name}\n\n${problem}`,
      is: 'step' as const,
      tone: 'no' as const,
    }
}

// What a model was told before anything was said to it, closed until
// opened, and drawn only then where the page can fetch it as it opens (the
// chat page's script, operator-talk-browser.ts): a conversation's contexts
// were three quarters of its page's 990 KB (T-2087). A page with no script
// draws them `whole`.
let instructing = (whole = false) => (said: string, ...inside: Node[]) =>
  (whole ? step : lazyStep)('read', said, '', ...inside)

// What a model was told is Markdown, drawn the way a reply is.
let written = markdown

// What a page has drawn of what its models were told: each layer and each
// tool, by its text. One drawn above is not drawn again: a conversation's
// asks and its helpers' are mostly told the same, and drawing each in full
// made Jeff's conversation 2.5 MB, 94% of it the same 90 tools (T-144992).
type Drawn = Set<string>
let fresh = (page: Drawn, text: string) => !page.has(text) && !!page.add(text)
let SAME = h('p', null, 'The same as above.')

// Each tool as the model was offered it: its name, opening on its
// description and the arguments it takes; those drawn above are counted.
let offered = (tools: Tool[], page: Drawn) => {
  let shown = tools.filter((t) => fresh(page, 'tool ' + JSON.stringify(t)))
  let rest = tools.length - shown.length
  return [
    ...shown.map((t) =>
      step(
        'tool',
        t.name,
        '',
        written(t.description),
        h(
          Body.Source,
          { mod: 'detail' },
          JSON.stringify(t.parameters, null, 2),
        ),
      )
    ),
    !rest
      ? null
      : shown.length
      ? h('p', null, `The other ${rest} are as above.`)
      : SAME,
  ]
}

// The tools an ask offered as a layer: one line each, in no order, so what
// changed is the tools put in, taken out or told differently.
let toolset = (tools: Tool[]): Layer => {
  let held = TOOLSETS.get(tools)
  if (held) return held
  let lines = tools.map((t) => JSON.stringify(t)).sort()
  let layer: Layer = {
    name: `${tools.length} tools`,
    key: 'tools',
    text: lines.join('\n'),
    lines,
    inside: (page) => offered(tools, page),
  }
  TOOLSETS.set(tools, layer)
  return layer
}
// Each offer's layer, once an offer read: every ask naming it shares it.
let TOOLSETS = new WeakMap<Tool[], Layer>()

/** A tool as a model was offered it (@yaks/model `Tool`). */
export type Tool = {
  name: string
  description: string
  parameters: Record<string, unknown>
}

/** The tool offers asks name (`sending{offer}`), by their sha. */
export type Offers = Map<string, Tool[]>

/** The instructions asks name (`sending{told}`), by their sha. */
export type Instructions = Map<string, string>

/** What asks name of what they sent: their tools and their instructions;
 * and whether what they were told is drawn `whole`, for a page with no
 * script to fetch it as it opens. */
export type Asked = {
  offers?: Offers
  instructions?: Instructions
  whole?: boolean
}

/** A layer of what a model was told: its name, what it holds drawn on a page
 * (once its text is drawn above, that it is the same), what tells a later
 * ask's from it (`key`, and `text`, what a person reads of it: no spacing, no
 * order), and what it lost and gained since a layer before it (`lines`). */
type Layer = {
  name: string
  key: string
  inside: (page: Drawn) => Node | Node[]
  text: string
  lines: string[]
}

// What a person reads of some lines: each without its spacing, none blank.
let read = (text: string) =>
  text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)

// A layer of Markdown, drawn once a page.
let prose = (name: string, text: string, key = name): Layer => ({
  name,
  key,
  text: read(text).join('\n'),
  lines: read(text),
  inside: (page) => fresh(page, key + '\n' + text) ? written(text) : SAME,
})

// What a layer lost and gained since the one before it: whole, when it is
// new; the lines gone and the lines come, when it changed.
let change = (now: Layer | undefined, before: Layer | undefined) => {
  let gone = (a?: Layer, b?: Layer) => {
    let kept = new Set(b?.lines)
    return (a?.lines ?? []).filter((l) => !kept.has(l))
  }
  let lines = (said: string, list: string[]) =>
    list.length
      ? [
        h(More.Label, {}, said),
        h(Body.Source, { mod: 'detail' }, list.join('\n')),
      ]
      : []
  return !before ? now!.inside(new Set()) : [
    ...lines('Taken out', gone(before, now)),
    ...lines('Put in', gone(now, before)),
  ]
}

// What a part a persona voiced is called: its heading, without the id before
// its title (@yaks/persona `voice`).
let heading = (part: string) => {
  let m = part.match(/^#+ (.*)\n?/)
  if (!m) return undefined
  let [first, ...rest] = m[1].split(' ')
  let id = rest.length > 0 && (HUMAN.test(first) || first.startsWith('#'))
  return { length: m[0].length, name: id ? rest.join(' ') : m[1] }
}

// The layers of a system prompt: each document its persona wears, by its
// title, base first, and what its host added after them (@yaks/persona
// `PART`). A rule inside a document stays in it. Most asks are told one of
// a few texts, each tens of kilobytes, so each is read once an isolate
// (`VOICED`): reading every ask's again was half of drawing a page (T-2087).
let voiced = (said: string): Layer[] => {
  let held = VOICED.get(said)
  if (held) return held
  let layers = layered(said)
  if (VOICED.size >= KEPT) VOICED.delete(VOICED.keys().next().value!)
  VOICED.set(said, layers)
  return layers
}
let VOICED = new Map<string, Layer[]>()
let KEPT = 16
let layered = (said: string): Layer[] =>
  said.split(PART).reduce(
    (parts: { name: string; text: string }[], part, i, all) => {
      let head = heading(part)
      let last = parts.at(-1)
      if (!head && last && i < all.length - 1) {
        last.text += PART + part
        return parts
      }
      return [...parts, {
        name: head?.name.trim() ||
          (i ? 'Its spaces, apps and connections' : 'Its instructions'),
        text: head ? part.slice(head.length) : part,
      }]
    },
    [],
  ).map((l) => ({ ...l, text: l.text.trim() })).filter((l) => l.text)
    .map((l) => prose(l.name, l.text))

// What a prompt entry is, by where it came from (@yaks/session `spawn`).
let RECALL_LABEL = 'What the person said before on this'
let NOTES: Record<string, string> = {
  'harness:fork': 'That it is a fork of the conversation',
  'delegation:instructions': 'The guidance it was started with',
  'harness:task': 'That the task is its own',
  [RECALL_SOURCE]: RECALL_LABEL,
  'operator:reads': 'Reads opened for these words',
  'operator:decisions': 'The decisions waiting on the person',
}

// The layers of an ask by key.
type Layers = Map<string, Layer>

// What changed between an ask's layers and the ask's before it: each layer
// new, changed or taken out, by what a person reads of it.
let changes = (now: Layers, was: Layers) =>
  [...new Set([...now.keys(), ...was.keys()])].flatMap((key) => {
    let [l, b] = [now.get(key), was.get(key)]
    let mark = !b ? 'new' : !l ? 'taken out' : l.text != b.text && 'changed'
    return mark ? [{ name: `${(l ?? b)!.name} (${mark})`, l, b }] : []
  })

// One entry holding a context's layers, each closed until opened; one at a
// later ask holds only what changed since the ask before (`was`), each with
// its change, drawn whole whatever the page drew above.
let context = (
  who: string,
  layers: Layer[],
  page: Drawn,
  was?: Layers,
  whole?: boolean,
) => {
  let instructed = instructing(whole)
  return was
    ? instructed(
      `The context ${who} was given changed here`,
      changes(new Map(layers.map((l) => [l.key, l])), was).map((c) =>
        instructed(c.name, change(c.l, c.b))
      ),
    )
    : instructed(
      `The context ${who} was given`,
      layers.map((l) => instructed(l.name, l.inside(page))),
    )
}

/** What a transcript's model was told, from the record: at its first ask, one
 * entry holding each layer of its system prompt (`sending{told}`, or the text
 * of an ask kept before, `sending{instructions}`),
 * each prompt entry before it (a fork's note, a helper's guidance) and the
 * tools it was offered (`sending{offer}`); and again at a later ask whose
 * context differs from the ask before it. A note stays in its session's
 * transcript, so every later ask there carries it until a note of its kind
 * replaces it. Each is drawn when its line is, in the page's order, so what
 * it says is above is. `sources` is given each ask's own entries: the notes
 * it carried, and itself. */
let briefed = (
  entries: Bundle[],
  who: string,
  { offers = new Map(), instructions = new Map(), whole }: Asked = {},
  page: Drawn = new Set(),
  sources: Map<string, string[]> = new Map<string, string[]>(),
): Told[] => {
  let last = new Map<string, Layers>()
  // The entries each session's last ask was told from: its notes and itself.
  let from = new Map<string, string[]>()
  // The notes each session's transcript holds, the newest of each kind.
  let held = new Map<string, Map<string, Note>>()
  let notes: Note[] = []
  let rows = entries.flatMap((b): Told[] => {
    let id = b.entity.eid
    if (b.prompt) {
      let text = String(comp(b, 'content')?.body ?? '')
      let name = NOTES[String(comp(b, 'prompt')?.source)] ??
        'A note it was given'
      if (text) notes.push({ id, ...prose(name, text) })
      return []
    }
    let sending = comp(b, 'sending')
    if (!b.ask || !sending) return []
    let session = String(comp(b, 'entry')?.session)
    let was = last.get(session)
    let said = typeof sending.instructions == 'string'
      ? sending.instructions
      : instructions.get(String(sending.told)) ?? ''
    let offer = typeof sending.offer == 'string' ? sending.offer : ''
    let tools = offers.get(offer)
    let kept = new Map(held.get(session))
    for (let n of notes.splice(0)) kept.set(n.key, n)
    held.set(session, kept)
    let noted = [...kept.values()]
    let own = [...noted.map((n) => n.id), id]
    let uses = [...from.get(session) ?? [], ...own]
    from.set(session, own)
    sources.set(id, own)
    let layers: Layer[] = [
      ...voiced(said),
      ...noted,
      ...tools ? [toolset(tools)] : [],
    ]
    let now = new Map(layers.map((l) => [l.key, l]))
    last.set(session, now)
    let publicLayers = was ? [] : layers.filter((l) => l.name != RECALL_LABEL)
    return layers.length && (!was || changes(now, was).length)
      ? [{
        id,
        uses,
        draw: () => context(who, layers, page, was, whole),
        ...publicLayers.length
          ? { first: () => context(who, publicLayers, page, undefined, whole) }
          : {},
      }]
      : []
  })
  // Notes no ask has sent yet.
  return notes.length
    ? [...rows, {
      id: notes[0].id,
      uses: notes.map((n) => n.id),
      draw: () => context(who, notes, page, undefined, whole),
    }]
    : rows
}

// A prompt entry as a layer of what a model was told.
type Note = Layer & { id: string }

// A line of what a model was told, drawn when the page reaches it, and the
// entries it was told from: the ask, the notes it carried, and the ask
// before it in its session, which says what changed since.
type Told = {
  id: string
  uses: string[]
  draw: () => Node
  first?: () => Node
}

/** A helper the Operator started: its session, the call that started it,
 * when one did, its transcript, and its row (@yaks/session/ui `Work`). */
export type Helper = {
  session?: string
  call?: string
  entries: Bundle[]
  line?: HelperLine
  work?: ActivityStep[]
  /** the stages of a build its work has reached (./build-stages.ts) */
  stages?: string[]
  /** what it is at between its calls (./operator-tool-work.ts) */
  between?: ActivityStep
  children?: Helper[]
  href?: string
}

/** What a conversation draws beside its own transcript: the helpers it
 * started, the tool offers its asks name, what its Operator is called, and
 * where a conversation opens, by its id after `opens/`. */
export type Seen = {
  helpers?: Helper[]
  steps?: Record<string, ReturnType<Names>>
  details?: Record<string, Details>
  threads?: Record<string, Thread>
  rooms?: Record<string, Room>
  roomNames?: Record<string, string>
  offers?: Offers
  instructions?: Instructions
  called?: string
  opens?: string
  /** where an id in the words opens for their reader, `{id}` where it goes
   * (`opening`) */
  mentions?: string
  /** the rows each reply's part shows, read as the reader
   * (./operator-part.ts `partKey`) */
  parts?: Record<string, Bundle[]>
  /** each line's files, by its eid */
  files?: Record<string, Kept>
  /** each call, by the entry it began at (@yaks/operator/operator-docs
   * `callsOf`) */
  calls?: Record<string, Call>
  /** what models were told drawn whole, for a page with no script to
   * fetch it as it opens */
  whole?: boolean
  /** that a fault stopped it, and its fix takes it up again
   * (operator-rerun.ts) */
  stalled?: boolean
  chat?: Record<string, ChatMark>
} & Naming

// What a helper was told, all its asks', in one place.
export let helped = (h: Helper, sent?: Asked, page?: Drawn): Told[] =>
  briefed(h.entries, 'the helper', sent, page)

let workRows = (work: ActivityStep[]) =>
  work.map((item): Row => {
    let label = h(StepLabel, { icon: item.icon }, item.label)
    let mark: '' | Tone = item.running ? 'on' : item.why ? 'no' : ''
    let via = item.href
      ? h('a', { href: item.href }, 'Open helper conversation')
      : null
    let name = item.why
      ? `${item.label.replace(/…$/, '')} — ${item.why}`
      : item.label
    return {
      id: item.id,
      node: via
        ? step(item.icon ?? 'tool', name, mark, via)
        : item.running
        ? h(Transcript.Live, {}, label)
        : item.why
        ? h(StepLabel, { icon: item.icon, failed: 1 }, name)
        : label,
    }
  })

// A closed fold's words: each step it names on a line of its own, and how many
// more it holds at the end of the last.
let leading = (
  shown: { id: string; live?: boolean; label: Node }[],
  more: number,
): Node =>
  h(
    Fragment,
    null,
    shown.map(({ id, live, label }, i) =>
      h(
        Transcript.Done,
        { key: id },
        live ? h(Transcript.Live, {}, label) : label,
        more && i == shown.length - 1
          ? h(Transcript.StepText, {}, `, and ${more} more`)
          : null,
      )
    ),
  )

let workLabel = (work: ActivityStep[]) => {
  let active = work.filter((s) => s.running)
  let shown = active.length ? active : work.slice(-1)
  let rest = work.length - shown.length
  return leading(
    shown.map((s) => ({
      id: s.id,
      live: s.running,
      label: h(
        StepLabel,
        { icon: s.icon },
        s.why ? `${s.label.replace(/…$/, '')} — ${s.why}` : s.label,
      ),
    })),
    rest,
  )
}

/** The work started by one delegation call, in the call's position. */
let Delegated = ({ work }: { work: ActivityStep[] }) => {
  let fold = useFold()
  let body = rows(workRows(work))
  return work.length <= 3 ? body : h(Disclosure, {
    ...fold,
    mod: ['quiet', 'step', work.some((s) => s.running) && 'running'],
    summary: h('div', {}, workLabel(work)),
  }, body)
}

let delegated = (
  helpers: Helper[],
  call: Bundle,
  chat?: ChatMark,
): Line | undefined => {
  let work = inOrderOfWork(helpers.flatMap((one) => one.work ?? []))
  if (!work.length) return
  return {
    id: call.entity.eid,
    uses: [call.entity.eid],
    node: h(Delegated, { work }),
    text: work.map((s) => s.label).join('\n'),
    chat,
    is: 'step',
    alone: true,
    anchored: true,
    ...work.some((s) => s.running) ? { running: true } : {},
  }
}

/** A line in its row, under its id, as the conversation and every fold in it
 * put one. */
export let row = transcriptRow

// Lines inside a fold, spaced as the conversation's are.
type Row = Pick<Line, 'id' | 'at' | 'node'>
let rows = (lines: Row[], after?: string) =>
  lines.length
    ? h(
      Transcript.Lines,
      { 'data-rows': '' },
      h(DatedRows<Row>, { lines, row, after }),
    )
    : null

/** The frame every line is drawn in, wherever it is drawn: what it says,
 * with the margin `view` draws beside it, and its menu, which its ⋯, a
 * right-click and a long press open (@yaks/operator/entry-actions). Copy,
 * Quote and Copy link need only the line; Hide and Restore need the entries
 * it draws, so a line of none (words no session has taken yet) goes without
 * them. */
export let framed = (
  line: Line,
  entries: Bundle[],
  view: View = person,
  beside: Heard = UNNAMED,
): Line => {
  let own = entries.find((b) => b.entity.eid == line.id)
  let aside = own ? margin(view, own, beside) : null
  let used = entries.filter((b) => line.uses.includes(b.entity.eid))
  let entered = used.filter((b) => b.entry)
  let at = line.at ?? (comp(own, 'created')?.at ??
    used.map((b) => comp(b, 'created')?.at).find(Boolean)) as
      | string
      | undefined
  let seqs = [own, ...entered].map((b) => comp(b, 'entry')?.seq)
    .filter((n) => typeof n == 'number') as number[]
  let seq = line.seq ?? (seqs.length ? Math.min(...seqs) : undefined)
  let archived = entered.filter((b) => b.archived).map((b) => b.entity.eid)
  let ids = archived.length ? archived : entered
    .filter((b) => b.entity.eid == line.id || line.of?.includes(b.entity.eid))
    .map((b) => b.entity.eid)
  let text = line.text ??
    (entered.length ? entered : used).map((b) =>
      spoken(b, String(comp(b, 'content')?.body ?? ''))
    ).filter(Boolean).join('\n\n')
  let menu = entryMenuId(line.id)
  let actions = entryActions({
    id: line.id,
    text,
    entries: ids,
    hidden: archived.length > 0,
  })
  return {
    ...line,
    at,
    ...seq == null ? {} : { seq },
    node: h(
      Transcript.Entry,
      {
        as: Reveal,
        mod: [line.is, 'actions', archived.length > 0 && 'hidden'],
        'data-chat': line.chat ? JSON.stringify(line.chat) : undefined,
      },
      h(
        Transcript.Subject,
        { ...menuOf(menu), tabIndex: -1 },
        aside
          ? h(Annotated, {}, h(Annotated.Content, {}, line.node), aside)
          : line.node,
      ),
      h(
        Transcript.Actions,
        {},
        h(MoreMenu, {
          id: menu,
          label: 'Entry actions',
          entity: {
            eid: line.id,
            title: cut(text, 140) || 'Conversation entry',
          },
          actions,
        }),
      ),
    ),
  }
}

/** A conversation's lines, each in its frame, drawn by the renderers `view`
 * loads; each run of steps one line that opens on them (`gathered`). */
export let lines = (
  entries: Bundle[],
  names: Names,
  seen: Seen = {},
  view: View = person,
): Line[] => {
  let { drawn, gather } = drawing(entries, names, seen, view)
  return activityRuns(
    drawn,
    (l) => (l.is == 'step' || l.is == 'notice') && !l.alone,
  ).map(gather)
}

// The id a run of steps from the line `first` on is drawn under.
let runFrom = (first: string) => derivedEid(['Steps', first].join('|'))

/** Whether a held line is a run of steps already holding one of `line`'s: a
 * step's frame can start partway through a run the page holds whole. */
export let runHolds = (
  held: { id: string; of?: string[] },
  line: { id: string; of?: string[] },
): boolean =>
  !!held.of?.length && held.id == runFrom(held.of[0]) &&
  (line.of ?? [line.id]).some((id) => held.of!.includes(id))

/** Whether `line` stands for a line a page holds by an id: that line, or a
 * run of steps that took it in, as one step or as a shorter run from one of
 * them. */
export let standsFor = (
  line: { id: string; of?: string[] },
): (id: string) => boolean => {
  let of = line.of ?? []
  let ids = new Set([line.id, ...of, ...of.map(runFrom)])
  return (id: string) => ids.has(id)
}

// Running calls remain visible together; when none are running the newest
// step stands for the fold. Keep the count visible while work is in progress.
let closedLine = (run: Line[]): Node | undefined => {
  let said = run.filter((l) => l.preview)
  if (!said.length) return undefined
  let active = said.filter((l) => l.tone == 'on')
  let newest = said.findLast((l) => l.is === 'step') ?? said.at(-1)!
  let shown = active.length ? active : [newest]
  return leading(
    shown.map((l) => ({ id: l.id, live: l.tone == 'on', label: l.preview })),
    run.length - shown.length,
  )
}

// A run of steps drawn closed says closedLine and lists nothing beneath it;
// opening it shows every step's full row.
let Activity = (
  { run, at, name, failed }: {
    run: Line[]
    at?: string
    name: string
    failed: number
  },
) => {
  let fold = useFold()
  let says = closedLine(run)
  return h(Disclosure, {
    ...fold,
    mod: ['quiet', 'step', run.some((l) => l.tone == 'on') && 'running'],
    summary: says
      ? h(
        'div',
        {},
        says,
        failed ? h(Transcript.StepFailed, {}, `${failed} failed`) : null,
      )
      : h(StepLabel, { group: true, failed }, name),
  }, rows(run, at))
}

// The line a run of steps is drawn as: the one step alone, or one step
// named for how many they are, opening on them. A step that did not work
// while the work went on leaves the run's line as it is; a run whose last
// step did not work failed, and its line says how many did in a small mark.
// Its id is made from its first step's, so it stays put as steps join it,
// and it draws every entry they draw (`of`), so the page puts it in place of
// the line its first step was.
let gathered = (
  run: Line[],
  frame: (line: Line, rows: Bundle[]) => Line,
  framedWith: (line: Line) => Bundle[],
): Line => {
  if (run.length < 2) return run[0]
  let tone = run.at(-1)!.tone == 'no' ? 'no' as const : undefined
  let failed = tone ? run.filter((l) => l.tone == 'no').length : 0
  let updates = run.some((l) => l.is == 'notice')
  let name = `${run.length} ${updates ? 'updates' : 'steps'}`
  let at = run.find((line) => line.at)?.at
  let seqs = run.flatMap((l) => l.seq ?? [])
  return frame({
    id: runFrom(run[0].id),
    at,
    ...seqs.length ? { seq: Math.min(...seqs) } : {},
    node: h(Activity, { run, at, name, failed }),
    text: name,
    of: run.flatMap((l) => l.of ?? [l.id]),
    uses: [...new Set(run.flatMap((l) => l.uses))],
    is: 'step',
    ...run.some((l) => l.tone == 'on') ? { running: true } : {},
    ...tone ? { tone } : {},
  }, run.flatMap(framedWith))
}

// Related receipts can repeat the same progress or final words, even with
// different `delivery.through` entries. Keep unrelated work and failures.
let echoOf = (
  b: Bundle,
  echoes: Map<string, Set<string>>,
) => {
  let delivery = comp(b, 'delivery')
  let child = delivery?.child
  if (
    !b.output || b.result || typeof child != 'string' || b.archived ||
    (delivery?.outcome && delivery.outcome != 'settled')
  ) return false
  let words = said(b).trim()
  if (!b.operator_reply) return false
  let seen = echoes.get(child) ?? new Set<string>()
  let echo = seen.has(words)
  seen.add(words)
  echoes.set(child, seen)
  return echo
}

// A conversation's lines before a run of steps is gathered, and how a run
// of them is: what `lines` draws, and `drawLines` draws one line of.
let drawing = (
  entries: Bundle[],
  names: Names,
  {
    helpers = [],
    steps,
    details,
    threads = {},
    rooms = {},
    roomNames,
    offers,
    instructions,
    called = 'the Operator',
    opens,
    files,
    calls: began,
    whole,
    stalled,
    chat,
  }: Seen = {},
  view: View,
) => {
  let page: Drawn = new Set()
  let told = new Map(
    briefed(entries, called, { offers, instructions, whole }, page)
      .map((
        r,
      ) => [r.id, r]),
  )
  let beside: Heard = {
    names,
    who: 'the Operator',
    opens,
    files,
    calls: began,
    roomNames,
    ...stalled ? { stalled } : {},
  }
  // The entries each line is framed with, which a run of them is framed with.
  let framing = new Map<string, Bundle[]>()
  let frame = (line: Line, rows: Bundle[]) => {
    framing.set(line.id, rows)
    return framed(line, rows, view, beside)
  }
  // A helper's context, each line of it drawn and framed as the
  // conversation's are.
  let context = (one: Helper) => {
    let briefs = helped(one, { offers, instructions, whole }, page)
    let byAsk = new Map(briefs.map((r) => [r.id, r]))
    return briefs.flatMap((r) => {
      let b = one.entries.find((b) => b.entity.eid == r.id)
      let said = b && draw(view, b, { ...beside, told: byAsk })
      return said
        ? [frame({ id: r.id, uses: r.uses, ...said }, one.entries)]
        : []
    })
  }
  let calls = new Set(entries.map((b) => b.entity.eid))
  // Each side's words on a call are drawn a turn at a time. A turn's line
  // reads and stands for every line said in it.
  let rowsOf = new Map(entries.map((b) => [b.entity.eid, b]))
  let { entries: talked, of: turnOf } = turns(entries)
  let saidIn = (id: string) => turnOf.get(id) ?? [id]
  let linesOf = (id: string) => saidIn(id).map((eid) => rowsOf.get(eid)!)
  let inside = asked(talked)
  let folds = new Map<string, Fold>()
  let drawn: (Line | Fold)[] = []
  let byId = new Map(talked.map((b) => [b.entity.eid, b]))
  let echoes = new Map<string, Set<string>>()
  for (let { entry: b, result } of joined(talked)) {
    let id = b.entity.eid
    let body = String(comp(b, 'content')?.body ?? '')
    let started = b.call ? helpers.filter((one) => one.call == id) : []
    let work = !b.archived && started.length &&
      delegated(started, b, chat?.[id])
    let thread = threads[id]
    let saying = thread || launching(b) || work || echoOf(b, echoes)
      ? null
      : draw(view, b, {
        ...beside,
        names: steps?.[id] ? () => steps[id] : names,
        details: details?.[id],
        result,
        told,
      })
    let unwrapped: Line[] = work
      ? [work]
      : thread
      ? [{ id, uses: [id], ...threaded(thread, whole) }]
      : saying
      ? [{
        id,
        uses: told.get(id)?.uses ??
          (b.call ? [id, ...result ? [result.entity.eid] : []] : saidIn(id)),
        ...turnOf.has(id) ? { of: saidIn(id), text: spoken(b, body) } : {},
        ...saying,
      }]
      : []
    let these = unwrapped.map((l) =>
      frame(
        chat?.[id] &&
          (l.is == 'theirs' || l.is == null || chat[id].work ||
            b.operator_reply && b.delivery)
          ? { ...l, chat: chat[id] }
          : l,
        result ? [b, result] : linesOf(id),
      )
    )
    // A room the words came from, as one line of its own just before them.
    if (rooms[id]) {
      these.unshift(frame({ ...roomed(rooms[id], called), uses: [id] }, [b]))
    }
    let at = inside.get(id)
    let fold = at && folds.get(at)
    if (fold) {
      fold.of.push(id)
      fold.uses.push(id, ...these.flatMap((l) => l.uses))
      fold.nodes.push(...these)
    } else if (at) {
      // The request opens under the caller's words before it, past what the
      // voice said since and the notes kept beside the request (`recall`);
      // with none since the last turn or the person's own words, its own
      // words stand for them.
      let call = calledOn(b)?.call
      let caller = (l: Line | Fold) => {
        let words = 'nodes' in l ? undefined : heard(byId.get(l.id))
        return calledOn(words?.b)?.call == call ? words : undefined
      }
      let back = drawn.findLastIndex((l) =>
        'nodes' in l || !!caller(l) || theirs(byId.get(l.id)!)
      )
      let by = drawn[back] && caller(drawn[back]) ||
        { b, said: spoken(b, body) }
      fold = {
        ...by,
        of: [...new Set([...saidIn(by.b.entity.eid), id])],
        uses: [...new Set([...saidIn(by.b.entity.eid), id])],
        nodes: [],
      }
      folds.set(at, fold)
      if (by.b == b) drawn.push(fold)
      else drawn[back] = fold
    } else drawn.push(...these)
  }
  let gather = (run: Line[]) =>
    gathered(run, frame, (l) => framing.get(l.id) ?? [])
  return {
    gather,
    drawn: [
      ...drawn.map((l) =>
        'nodes' in l
          ? frame({
            id: l.of[0],
            of: l.of,
            uses: l.uses,
            node: h(Called, l),
            text: l.said,
            is: 'theirs',
          }, linesOf(l.b.entity.eid))
          : l
      ),
      // A helper no step of these started (one given a task) closes the
      // list.
      ...helpers.filter((h) => !h.call || !calls.has(h.call))
        .flatMap((h) => context(h)),
    ],
  }
}

// What a call's talking model asked the Operator (`calledOn`'s `asked`)
// through the Operator's written answer, by the request each entry belongs
// to: the exchange inside a turn of the call. The lines said aloud on it are
// not part of it, and the next words given end it, answered or not.
export let asked = (entries: Bundle[]): Map<string, string> => {
  let inside = new Map<string, string>()
  let open: string | undefined
  for (let b of entries) {
    let id = b.entity.eid
    if (calledOn(b)?.asked) {
      open = id
    } else if (!open || b.notice && calledOn(b)) continue
    else if (theirs(b)) {
      open = undefined
      continue
    }
    inside.set(id, open)
    if (
      b.output && !b.notice && !b.reasoning && comp(b, 'content')?.body
    ) open = undefined
  }
  return inside
}

// A turn of a call: the caller's words (`said`, of `b`), and folded under
// them the request their talking model made of them, the Operator's work
// and its written answer, `of` and `uses` the ids it is drawn from.
type Fold = {
  b: Bundle
  said: string
  of: string[]
  uses: string[]
  nodes: Line[]
}

// The caller's words on a call, as they were heard.
let heard = (b?: Bundle) => {
  let called = calledOn(b)
  if (
    !b || !called || called.said || called.began || called.notes || !b.notice
  ) return
  let said = spoken(b, String(comp(b, 'content')?.body ?? ''))
  return said ? { b, said } : undefined
}

// The caller's words, and under them a step holding what the Operator was
// asked of them and did, which the mark of the channel they came by opens
// too, in their bubble before them as every line's is (`input`).
let Called = ({ b, said, nodes }: Fold) => {
  let fold = useFold()
  let did = 'What the Operator did with it'
  let browser = calledOn(b)?.via == BROWSER_VOICE
  let by = browser
    ? 'What the Operator did with your voice message'
    : 'By phone: what the Operator did with it'
  return h(
    Fragment,
    null,
    yours(
      said,
      h(
        Transcript.Via,
        {},
        h(DisclosureMark, {
          ...fold,
          'data-tip': by,
          'aria-label': by,
        }, h(Icon, { of: browser ? icons.mic : icons.phone })),
      ),
    ),
    h(
      Disclosure,
      { ...fold, mod: 'quiet', summary: did },
      rows(nodes, comp(b, 'created')?.at as string | undefined),
    ),
  )
}

/** What the Operator's kinds of line are drawn with: where a helper's own
 * conversation opens, by its id after `opens/`, and what each model was
 * told, by the entry it is drawn at (`briefed`). */
type Heard = Beside & {
  opens?: string
  told?: Map<string, Told>
  files?: Record<string, Kept>
  calls?: Record<string, Call>
  roomNames?: Record<string, string>
  details?: Details
}

/** A view of a conversation: the renderers it loads, defined from a list
 * (`PERSON`, and what a view loads beside it). */
export type View = Registry<Kind<Heard>>

// A frame drawn outside a conversation (words no session has taken yet),
// whose lines name no tools.
let UNNAMED: Heard = { names: namer({}) }

// An answer's words, without a sentinel it ended them with (@yaks/session/turn
// `worded`).
let said = (b: Bundle) => {
  let body = String(comp(b, 'content')?.body ?? '')
  return b.output ? worded(body) : body
}

// A model's prose, including a progress update written beside its calls.
// Reasoning, errors and deliveries have their own renderers.
export let WORDS =
  '.output&.content&!reasoning&!notice&!exception&!delivery&!refusal&!failed'
let replyWords = (b: Bundle): string => {
  let text = said(b)
  return text.trim() && !passes(text) ? text : ''
}

/** A candidate from the history read that actually starts a new run. */
export let transcriptWords = (b: Bundle): boolean =>
  b.output ? !!replyWords(b) : theirs(b)

let proseLine = (b: Bundle): Said | null => {
  let text = replyWords(b)
  return text ? { node: reply(text), text } : null
}

// A contact the person asked to add: the card that confirms it, and once it
// is answered, what came of it.
let contact = (b: Bundle): Said => ({
  node: b.verified
    ? h(Notice, {}, 'Your contact is confirmed.')
    : b.cancelled
    ? h(Notice, {}, 'The contact verification request is no longer active.')
    : String(comp(b, 'operator_contact')?.address ?? '').includes('@')
    ? h(Notice, {}, 'Check your email for the contact verification code.')
    : contactCard(said(b)),
})

// How long a call went on, as its line says it.
let lasted = (seconds: number) =>
  seconds < 60 ? 'under a minute' : `${Math.round(seconds / 60)} min`

// Where a call began: a line saying what it was and how long it went on,
// which opens the notes made of it (@yaks/operator/operator-docs), each a
// doc of its own.
let callLine = ({ via, seconds, notes }: Call): Said => {
  let name = `${
    via == BROWSER_VOICE ? 'Voice call' : via ? `${via} call` : 'Call'
  }, ${lasted(seconds)}${notes.length ? ' · Notes' : ''}`
  return {
    node: notes.length
      ? step(
        'chat',
        name,
        '',
        ...notes.flatMap((n) => [
          h(More.Label, {}, n.title),
          written(n.body),
        ]),
      )
      : h(Notice, {}, name),
    text: name,
  }
}

/** Retry the saved request, including its files, only after intake failed. */
export let intakeStopped = (message: string, request: string): ReactNode =>
  h(
    Fragment,
    null,
    trouble(message),
    h(
      Button,
      { type: 'button', mod: 'quiet', 'data-intake-retry': request },
      'Try again',
    ),
  )

// A person's line, as `input` draws it with what the conversation knows of
// it: the files it came with and the room it came from.
let theirLine = (b: Bundle, { files, roomNames }: Heard) => {
  let words = input(
    b,
    said(b),
    files?.[b.entity.eid],
    roomNames?.[b.entity.eid],
  )
  let intake = comp(b, 'intake')
  let status = intake?.progress as Progress | undefined
  return status
    ? h(
      Fragment,
      null,
      words,
      intake?.retry
        ? intakeStopped(status.message, String(intake.item))
        : status.state == 'failed'
        ? trouble(status.message)
        : h(Notice, {}, status.message),
    )
    : words
}

// A line of a call its talking model hears and speaks: theirs, or its own
// (old rows, before its own were outputs). Where the call began is its line
// (`callLine`); that notes of it were asked for is the model's to read; what
// it asked of the Operator is the person's words.
let onCall = (b: Bundle, heard: Heard): Said | null | undefined => {
  let called = calledOn(b)!
  let call = called.began ? heard.calls?.[b.entity.eid] : undefined
  if (call) return callLine(call)
  if (called.began || called.notes) return null
  if (!b.notice || !said(b)) return undefined
  if (called.said) {
    let text = spoken(b, said(b))
    let [name, label] =
      VIA[called.via == BROWSER_VOICE ? BROWSER_VOICE : 'voice']!
    return text
      ? {
        node: h(
          Transcript.Reply,
          {},
          h(ChannelBadge, { of: icons[name], label }),
          text,
        ),
        text,
      }
      : null
  }
  return { node: theirLine(b, heard), is: 'theirs' }
}

// A helper the person or the Operator stopped (@yaks/session `stopAll`, the
// only stop here), told to the session that started it in its report and, up
// the conversation, in a notice of its end (older rows: `operator_stopped`).
let halted = (
  helper: unknown,
  { opens }: Heard,
  who = 'You',
): Said => ({
  node: opens
    ? step(
      'run',
      `${who} stopped this work.`,
      '',
      h('a', { href: `${opens}/${helper}` }, 'Open helper conversation'),
    )
    : h(Notice, {}, `${who} stopped this work.`),
})

// How `stopAll` words a stop a session made, which ends its receipt; the last
// is the wording of older rows.
let BY_SESSION =
  /(^|\n)(Stopped by session \S+\.|Session \S+ stopped helper \S+\.|Your Operator stopped this work because the request changed\.)$/

// A helper's end: stopped, or heard back from.
let delivered = (b: Bundle, heard: Heard) => {
  let delivery = comp(b, 'delivery')!
  return delivery.outcome == 'stopped' && delivery.child != null
    ? halted(
      delivery.child,
      heard,
      BY_SESSION.test(said(b)) ? 'The Operator' : 'You',
    )
    : helper(b, said(b), heard)
}

// What a helper was asked by the session that started it, the first line
// of its own conversation (@yaks/session `children`): its brief, drawn open
// at the top of its page as the words it answers, marked as the
// conversation's, never folded among its steps.
let isBrief = (b: Bundle) =>
  comp(b, 'entry')?.from == 'your parent session' && !b.prompt
let BRIEF = 'What the conversation asked of it'
let note = (text: string): Said & { alone: true } => ({
  node: h(Transcript.Note, {}, text),
  text,
  is: 'notice',
  alone: true,
})
let brief = (b: Bundle): Said => ({
  ...note(said(b)),
  node: h(
    Transcript.Note,
    {},
    h(
      Transcript.Source,
      { 'data-brief': '' },
      BRIEF,
    ),
    written(said(b)),
  ),
})

let scheduled = (b: Bundle) => {
  let text = scheduledNotice(b)
  return text ? note(text) : undefined
}

let outsideAgent = (b: Bundle, heard: Heard) => {
  let kept = heard.files?.[b.entity.eid]
  return {
    ...note(spoken(b, said(b))),
    node: h(
      Fragment,
      null,
      system(b, said(b), 'From an outside agent'),
      kept ? attached(kept.message, kept.files, 'end') : null,
    ),
  }
}

// What a call's step opens on, as the server worked it out (`Lines.details`)
// or from the call and result themselves.
let accountOf = (
  b: Bundle,
  { names, result }: Pick<Heard, 'names' | 'result'>,
) => {
  let call = comp(b, 'call')!
  return detailsOf(b, result, names(String(call.to), call.args as Comp).done)
}

/** The kinds of line only the Operator's rows have, ahead of every
 * transcript's (@yaks/session `kinds`): a call's step with the files it
 * brought back, an approval's card, a contact card, a line of a phone call, a helper stopped or
 * heard back from, a line the platform wrote, a helper's brief, and a
 * person's words with the channel they came by and the files they sent. */
let own = (summary: boolean): Kind<Heard>[] => [
  // Each file a step made or read, named in a quiet line that opens to
  // what it holds: "Made export.pdf", "Read notes.txt".
  kind('.call', (b, heard) => {
    let why = whyStep(heard.result) ?? whyStep(b)
    let result = heard.result ?? (why ? { ...b, failed: {} } : undefined)
    let step = draw(conversation, b, {
      ...heard,
      result,
      failureReason: why,
      summary,
      ...summary
        ? { stepDetails: drawDetails(heard.details ?? accountOf(b, heard)) }
        : {},
    })!
    let kept = heard.result && heard.files?.[heard.result.entity.eid]
    return kept
      ? {
        ...step,
        node: h(
          Fragment,
          null,
          step.node,
          ...kept.files.map(({ name, mime }, file) =>
            shown('make', 'Made', { name, mime, message: kept.message, file })
          ),
          ...(kept.read ?? []).map((read) => shown('read', 'Read', read)),
        ),
      }
      : step
  }),
  kind('.operator_approval', (b) => ({ node: approvalCard(b) })),
  kind('.operator_contact', contact),
  kind('.voice_call&!output', onCall),
  kind('.operator_call&!output', onCall),
  kind('.operator_stopped&!result', (b, heard) => {
    let helper = comp(b, 'operator_stopped')?.helper
    return helper == null ? undefined : halted(helper, heard)
  }),
  kind(WORDS, proseLine),
  kind('.delivery&.operator_reply&.output', proseLine),
  kind('.delivery&.output', proseLine),
  kind('.delivery&!result', (b, heard) => delivered(b, { ...heard, summary })),
  kind(
    '.system',
    (b) =>
      scheduled(b) ??
        (recovery(said(b)) ||
            summary && ['error', 'support'].includes(cameBy(b).name ?? '')
          ? null
          : said(b) && cameBy(b).name == 'tasks'
          ? taskReview(b)
          : said(b)
          ? {
            node: system(b, said(b)),
            preview: h(StepLabel, { icon: 'tool' }, 'System update'),
            is: 'notice',
          }
          : undefined),
  ),
  kind(
    '',
    (b, heard) =>
      scheduled(b) ??
        (told(b, said(b))
          ? helper(b, said(b), { ...heard, summary })
          : isBrief(b)
          ? brief(b)
          : comp(b, 'entry')?.from == 'an outside agent'
          ? outsideAgent(b, heard)
          : theirs(b) ||
              heard.files?.[b.entity.eid]?.files.length
          ? { node: theirLine(b, heard), is: 'theirs' }
          : null),
  ),
]

// What a model was given, at the ask that sent it, or at the first of the
// notes no ask has sent yet: a step opening on each layer.
let given = (face: 'draw' | 'first'): Kind<Heard>['draw'] => (b, { told }) => {
  let show = told?.get(b.entity.eid)?.[face]
  return show && {
    node: show(),
    preview: h(StepLabel, { icon: 'read' }, 'Model context'),
    is: 'step',
  }
}

/** The line of the context a model was given, a conversation's and each
 * helper's: a view without it draws none. */
export let CONTEXT: Kind<Heard>[] = [
  kind('.ask', given('draw')),
  kind('.prompt', given('draw')),
]

/** The admin transcript has every change to the model's context. */
export let DEBUG: Kind<Heard>[] = [
  ...own(false),
  ...CONTEXT,
  ...conversation.renderers,
]

/** The person's transcript shows recall separately from the initial context. */
export let PERSON: Kind<Heard>[] = [
  ...own(true),
  kind('.ask', given('first')),
  kind<Heard>('.prompt', remembered),
  ...conversation.renderers,
]
let person = define(PERSON)

// The platform's prompt to resume an interrupted turn is for the model only:
// the person's conversation never draws it.
let recovery = (body: string) => body.startsWith('System recovery:')

// Words the platform wrote into the conversation (`system`): a recovery, an
// error to fix. The source sits above the notice's words.
let system = (b: Bundle, body: string, from?: string) => {
  let [, label] = VIA[String(cameBy(b).name)] ?? []
  return h(
    Transcript.Note,
    {},
    h(Transcript.Source, {}, from ?? label ?? 'From the system'),
    written(spoken(b, body)),
  )
}

// The platform's own prompt to look over open tasks: one quiet step, opening
// on what it asked.
let taskReview = (b: Bundle): Said => {
  let name = 'Review of open tasks'
  return {
    node: step('list', name, '', written(spoken(b, said(b)))),
    preview: h(StepLabel, { icon: 'list' }, name),
    text: name,
    is: 'notice',
  }
}

/** A closed outside conversation, drawn at its single delivery notice: who
 * chatted (`who`, "An outside agent for Ada") and the chat's own lines,
 * which a page that draws its folds as they open has only once one does. */
export type Thread = {
  session: string
  who: string
  /** where a conversation opens, which its chat's page is under */
  opens?: string
  lines?: Lines
  /** on a page, its lines could not be fetched as its fold opened */
  failed?: boolean
}

/** A fold a page opens: its line's id, and the outside chat it opens there
 * (the chat's session, `Thread.session`). */
export type OpenedFold = {
  line: string
  chat?: string
  /** the earlier lines it came in, read again to open it (operator-talk.ts
   * `prior`) */
  before?: string
}

/** On a chat's step, the chat's session: the chat a page opening its fold
 * asks for (operator-talk-browser.ts `mountTalk`). */
export let CHAT_SESSION = 'data-chat-session'
/** On a fold's Try again, which asks for what it holds again. */
export let FOLD_RETRY = 'data-fold-retry'

// A step like any other, named for whom the Operator chatted with, opening
// on the chat itself. The notice's body is the model's recap of the chat,
// never drawn: the chat's lines say it in the person's words. A chat runs to
// megabytes drawn and is rarely opened, so it is drawn only once opened,
// unless the page draws everything `whole`; until a page holds its lines, it
// holds Loading, which the page fetches them for as it opens.
let threaded = (thread: Thread, whole?: boolean) => {
  let name = 'Chatted with ' + thread.who.replace(/^./, (c) => c.toLowerCase())
  let opens = thread.opens ?? thread.lines?.opens
  let node = (whole ? step : lazyStep)(
    'chat',
    h('span', { [CHAT_SESSION]: thread.session }, name),
    '',
    opens
      ? h(
        'p',
        null,
        h(
          'a',
          { href: `${opens}/${thread.session}` },
          'Open the conversation',
        ),
      )
      : null,
    thread.lines ? rows(drawLines(thread.lines)) : thread.failed
      ? h(
        Notice,
        { mod: 'negative' },
        'This could not be opened. ',
        h(
          Button,
          { type: 'button', mod: 'quiet', [FOLD_RETRY]: '' },
          'Try again',
        ),
      )
      : h(Loading, null),
  )
  return {
    node,
    text: name,
    preview: h(StepLabel, { icon: 'chat' }, name),
    is: 'step' as const,
  }
}

/** A chat room words came from (`chat_message{room}`), drawn before the
 * newest of them: what the platform is called and the room (`chat_room`),
 * and what was said there, oldest first, as `chat_message` rows keep it,
 * everyone's and the Operator's answers (`ours`). `more` says the room
 * holds more than these. */
export type Room = {
  eid: string
  platform: string
  name?: string
  said: { who: string; body: string; at?: string; ours?: boolean }[]
  more?: boolean
}

/** The id of a room's line: one for the room, wherever it is drawn. */
export let roomLine = (room: string): string =>
  derivedEid(['Room', room].join('|'))

// A step like any other, named for the room, how many messages it holds and
// the newest, opening on all of them, each quoted with who said it and when.
let roomed = (room: Room, called: string) => {
  let last = room.said.at(-1)
  let count = `${room.said.length}${room.more ? '+' : ''} message${
    room.said.length == 1 && !room.more ? '' : 's'
  }`
  let name = [
    `${room.platform}, ${room.name ?? 'a room'}`,
    count,
    last && `${last.ours ? called : last.who}: ${cut(last.body, 80)}`,
  ].filter(Boolean).join(' · ')
  let node = step(
    'chat',
    name,
    '',
    ...room.said.map((m) =>
      h(
        Quote,
        {},
        h(Quote.Text, {}, m.body),
        h(
          Quote.By,
          {},
          h('span', {}, m.ours ? called : m.who),
          ...m.at ? [h(Transcript.When, { at: m.at })] : [],
        ),
      )
    ),
  )
  return {
    id: roomLine(room.eid),
    node,
    text: name,
    is: 'step' as const,
    alone: true,
  }
}

/**
 * Lines as a page's socket sends them: each line by the id it is put by and
 * the entries it reads (`uses`), those entries in the transcript's order,
 * and what they are drawn with beside them (the tools their calls name and
 * whom they work for, the helpers their calls started, the tool offers their
 * asks name, what the Operator is called and where a conversation opens).
 * {@link drawLines} draws each from these alone, as the conversation drew it.
 */
export type Lines = {
  threads?: Record<string, Thread>
  /** the rooms words came from, by the entry each is drawn before */
  rooms?: Record<string, Room>
  roomNames?: Record<string, string>
  /** each line, and the entries it draws when it draws more than its own,
   * which it is drawn in place of */
  lines: Sending[]
  entries: Bundle[]
  tools: Record<string, Named>
  /** how each call reads, and what its step opens on, by the call's eid */
  steps?: Record<string, ReturnType<Names>>
  details?: Record<string, Details>
  person?: string | null
  helpers: Helper[]
  offers: Record<string, Tool[]>
  /** the instructions their asks name, by sha */
  instructions?: Record<string, string>
  called?: string
  opens?: string
  /** what the entities their prose names are called, by eid
   * (@yaks/session `Naming`) */
  ids?: Record<string, string>
  /** the files of the lines they read, by eid */
  files?: Record<string, Kept>
  /** the calls that began at the lines they read, by eid */
  calls?: Record<string, Call>
  /** that a fault stopped it, and its fix takes it up again */
  stalled?: boolean
}

// The sha an ask names of what it sent, under `name`: its tools' (`offer`)
// or its instructions' (`told`).
let named = (name: string) => (b: Bundle) => {
  let sha = comp(b, 'sending')?.[name]
  return typeof sha == 'string' ? sha : ''
}

/** A line as {@link Lines} sends it: a helper's row says whether it is live. */
export type Sending = {
  id: string
  chat?: ChatMark
  uses: string[]
  of?: string[]
  live?: boolean
}

/**
 * The lines a page holds once `line` came, by id: in its own place, or in
 * the place of the first line it now draws (a step a run of steps took in),
 * else after the others. A helper stays where it was first put, even while
 * it works. The web
 * page (operator-talk.ts `heard`) and the iOS app put lines alike.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { put } from './operator-draw.ts'
 * type Held = { id: string; of?: string[]; live?: boolean }
 * let held: Held[] = [{ id: 'ask' }, { id: 'row', live: true }]
 * let ids = (ls: { id: string }[]) => ls.map((l) => l.id)
 * equal(ids(put(held, { id: 'reply' })), ['ask', 'row', 'reply'])
 * equal(ids(put(held, { id: 'you' }, true)), ['ask', 'row', 'you'])
 * equal(ids(put(held, { id: 'run', of: ['ask'] })), ['run', 'row'])
 * equal(ids(put<Held>([{ id: 'row' }], { id: 'reply' })), ['row', 'reply'])
 * ```
 */
export let put = <
  T extends {
    id: string
    of?: string[]
    live?: boolean
    anchored?: boolean
    seq?: number
    is?: string
  },
>(
  held: T[],
  line: T,
  _theirs = false,
): T[] => {
  let stands = standsFor(line)
  let taken = (l: T) => l.id != line.id && stands(l.id)
  let at = held.findIndex((l) => stands(l.id))
  let next = [...held]
  if (at >= 0) next[at] = line
  else {
    // Work kept at its launch point can come before the words said ahead of
    // it, so either one new goes by its place in the transcript.
    let placed = (l: T) => l.anchored || l.is == 'helper'
    at = line.seq == null
      ? -1
      : next.findIndex((l) =>
        l.seq != null && l.seq > line.seq! && (placed(line) || placed(l))
      )
    if (at < 0) at = next.length
    next.splice(at, 0, line)
  }
  return next.filter((l, i) => i == at || !taken(l))
}

/** Whether drawing `line` reads what a model was sent: its instructions and
 * tools, which run to many times the rest of a conversation and which a page
 * draws in a closed fold. */
export let briefs = (
  line: Line,
  entries: Bundle[],
  seen: Seen = {},
): boolean => {
  let used = new Set(line.uses)
  let sent = (b: Bundle) => {
    let sending = b.ask && comp(b, 'sending')
    return !!sending &&
      !!(sending.offer || sending.told || sending.instructions)
  }
  return entries.some((b) => used.has(b.entity.eid) && sent(b)) ||
    (seen.helpers ?? []).some((h) =>
      (h.call && used.has(h.call) ||
        h.entries.some((b) => b.entity.eid == line.id)) &&
      h.entries.some(sent)
    )
}

/** These lines of `entries`, as {@link Lines}: only what they read. A
 * helper's lines are only what it was told (its asks and notes), all a
 * step it started draws of it. */
export let wire = (
  drawn: Line[],
  entries: Bundle[],
  seen: Seen = {},
  names: Names = namer(seen),
): Lines => {
  let used = new Set(drawn.flatMap((l) => l.uses))
  // A page redraws the label and the account the server made of each call. The
  // raw arguments, results and diagnostics stay in the Operator's transcript.
  let steps: Record<string, ReturnType<Names>> = {}
  let details: Record<string, Details> = {}
  let results = new Map(
    entries.flatMap((b) =>
      b.result ? [[String(comp(b, 'result')!.call), b] as const] : []
    ),
  )
  let read = entries.filter((b) => used.has(b.entity.eid)).map((b) => {
    let schedule = scheduledNotice(b)
    if (schedule) {
      return {
        entity: b.entity,
        entry: { ...comp(b, 'entry') },
        created: { at: comp(b, 'created')?.at },
        channel: { name: cameBy(b).name },
        ...b.archived ? { archived: {} } : {},
        system: {},
        content: { body: schedule },
      }
    }
    let call = comp(b, 'call')
    if (call) {
      let id = b.entity.eid
      steps[id] = names(String(call.to), call.args as Comp)
      details[id] = accountOf(b, { names, result: results.get(id) })
      return { ...b, call: { to: call.to, name: call.name, args: {} } }
    }
    let receipt = String(comp(b, 'content')?.body ?? '').match(LEGACY)
    let outcome = comp(b, 'delivery')?.outcome ?? receipt?.[1]
    if (outcome == 'failed') {
      return { ...b, content: { body: receipt?.[0] ?? '' } }
    }
    if (!b.result && !b.exception && !b.refusal && !b.failed) return b
    let { content, response: _, result: _result, ...row } = b
    let result = comp(b, 'result')
    return {
      ...row,
      ...result ? { result: { call: result.call } } : {},
      ...b.exception ? { exception: {} } : {},
      ...b.failed ? { failed: {} } : {},
      ...b.refusal ? { refusal: { code: comp(b, 'refusal')?.code } } : {},
      ...!b.result && comp(b, 'refusal')?.code == 'limit' ? { content } : {},
    }
  })
  let helpers = (seen.helpers ?? []).filter((h) =>
    h.call && used.has(h.call) ||
    drawn.some((l) => h.entries.some((b) => b.entity.eid == l.id))
  ).map((h) => ({ ...h, entries: h.entries.filter((b) => b.ask || b.prompt) }))
  let asks = [...read, ...helpers.flatMap((h) => h.entries)]
  let offers = new Set(asks.map(named('offer')))
  let told = new Set(asks.map(named('told')))
  let tools = new Set(read.map((b) => String(comp(b, 'call')?.to ?? '')))
  let said = JSON.stringify([read, helpers])
  let ids = Object.entries(seen.ids ?? {}).filter(([eid]) => said.includes(eid))
  let files = Object.entries(seen.files ?? {}).filter(([eid]) => used.has(eid))
  let calls = Object.entries(seen.calls ?? {}).filter(([eid]) => used.has(eid))
  return {
    lines: drawn.map(({ id, uses, of, live, chat }) => ({
      id,
      uses,
      ...chat ? { chat } : {},
      ...of ? { of } : {},
      ...live ? { live } : {},
    })),
    entries: read,
    ...Object.keys(steps).length ? { steps, details } : {},
    tools: Object.fromEntries(
      Object.entries(seen.tools ?? {}).filter(([eid]) => tools.has(eid)),
    ),
    ...seen.person ? { person: seen.person } : {},
    helpers,
    threads: Object.fromEntries(
      Object.entries(seen.threads ?? {}).filter(([id]) => used.has(id)),
    ),
    rooms: Object.fromEntries(
      Object.entries(seen.rooms ?? {}).filter(([id]) => used.has(id)),
    ),
    roomNames: Object.fromEntries(
      Object.entries(seen.roomNames ?? {}).filter(([id]) => used.has(id)),
    ),
    offers: Object.fromEntries(
      [...seen.offers ?? []].filter(([sha]) => offers.has(sha)),
    ),
    instructions: Object.fromEntries(
      [...seen.instructions ?? []].filter(([sha]) => told.has(sha)),
    ),
    ...seen.called ? { called: seen.called } : {},
    ...seen.opens ? { opens: seen.opens } : {},
    ...ids.length ? { ids: Object.fromEntries(ids) } : {},
    ...files.length ? { files: Object.fromEntries(files) } : {},
    ...calls.length ? { calls: Object.fromEntries(calls) } : {},
    ...seen.stalled ? { stalled: true } : {},
  }
}

/** Each line {@link Lines} sends, drawn from the entries it reads, as the
 * whole conversation draws it, whether it is the person's own words, and
 * the entries it draws when it draws more than its own. A run of steps is
 * gathered again from the steps it draws. */
export let drawLines = (
  sent: Lines,
): (
  & Sending
  & Pick<Line, 'node' | 'at' | 'seq' | 'is' | 'tone' | 'running' | 'anchored'>
)[] => {
  let seen = {
    ...sent,
    offers: new Map(Object.entries(sent.offers ?? {})),
    instructions: new Map(Object.entries(sent.instructions ?? {})),
  }
  let names = namer(sent)
  return sent.lines.flatMap(({ id, uses, of = [], chat }) => {
    let reads = new Set(uses)
    let helpers = (sent.helpers ?? []).filter((h) =>
      h.call && reads.has(h.call) ||
      h.entries.some((b) => b.entity.eid == id || of.includes(b.entity.eid))
    )
    let entries = sent.entries.filter((b) => reads.has(b.entity.eid))
    let { drawn, gather } = drawing(
      entries,
      names,
      { ...seen, helpers, ...chat ? { chat: { [id]: chat } } : {} },
      person,
    )
    let line = drawn.find((l) => l.id == id) ??
      (of.length ? gather(drawn.filter((l) => of.includes(l.id))) : undefined)
    if (!line || line.id != id) return []
    let { at, seq, is, live, tone, running, anchored } = line
    return [{
      id,
      uses,
      at,
      ...seq == null ? {} : { seq },
      node: called(sent.ids, line.node),
      ...chat ? { chat } : {},
      ...is ? { is } : {},
      ...tone ? { tone } : {},
      ...running ? { running } : {},
      ...anchored ? { anchored } : {},
      ...line.of ? { of: line.of } : {},
      ...live ? { live } : {},
    }]
  })
}

/** The native kit appearance of a conversation. */
export { transcriptLook as look } from '@yaks/ui/parts'
