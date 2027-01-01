// What a person has been sent: before anyone writes to somebody, they read
// what that person already got, on every channel, from people, agents and the
// platform alike, with the person's answers between. Jeff, after one person
// got three letters and eight texts in an afternoon: "if you ever send a
// message to a person, you must first bring into context everything sent to
// him in the last week, personal or automated. As well as the last N
// messages. The greater of those two."
//
// One read, specialized by data: a channel is the component a message wears
// (`mail`, `text`) and the property on a person that it reaches them at
// (`email.address`, `phone.number`). A message is to the person when its
// `deliver.to` names any row wearing one of their addresses or numbers, or
// its `to` is one of them; from the person when its `from` is. Every send
// path asks this before it sends (./tools.ts, @yaks/phone/tools, yaks.app's
// Operator channels), so the writer sees it at the moment of writing.

import type { Bundle, Comp, Eid } from '@yaks/graph'
import { type Built, joined, line, sub } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import { DELIVER } from './comp.ts'
import { moment } from './inbound.ts'

/** A way to reach a person: the component a message wears, and where on the
 * person its address lives. */
export type Channel = {
  /** what this channel's messages are called, in a history line */
  noun: string
  /** the component a message on it wears, holding its `from`, `to` and `at` */
  message: string
  /** the component on a person that holds their address */
  on: string
  /** that component's address property */
  prop: string
}

/** Letters and texts: every channel a graph here can send on. */
export let CHANNELS: Channel[] = [
  { noun: 'letter', message: 'mail', on: 'email', prop: 'address' },
  { noun: 'text', message: 'text', on: 'phone', prop: 'number' },
]

/** Where messages are kept: anything that answers a query line, such as a
 * graph or a store's door. Its vocabulary, where it says one, keeps a
 * channel it does not declare out of its reads. */
export type Source = {
  read: (q: Built) => Bundle[] | Promise<Bundle[]>
  vocab?: Vocab
  /** Which store this is, such as a space's slug, where a reader opens one of
   * its messages by naming it; none for the reader's own graph. */
  name?: string
  /** A recipient-scoped source that already supplies the whole messages. */
  messages?: () => Promise<Bundle[]>
}

/** How far back a history reaches: everything in the last `days`, or the
 * last `last` messages sent to the person if those reach further. */
export type Span = { now?: string; days?: number; last?: number }

let str = (v: unknown): string => v == null ? '' : String(v)
let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  b?.[name] as Comp | undefined
let uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))]
let some = (lines: Built[]) => lines.length ? joined(lines, '|') : undefined

// The channels whose messages a store keeps (`by: 'message'`), or whose
// addresses it keeps on people (`by: 'on'`): one without @yaks/phone has no
// `text` to read.
let declared = (
  { vocab }: Source,
  by: 'message' | 'on' = 'message',
): Channel[] => vocab ? CHANNELS.filter((c) => vocab.comp(c[by])) : CHANNELS

/** When a message was sent or arrived: its own `at`, else when it was
 * delivered, else when it was written. */
export let when = (b: Bundle): string =>
  CHANNELS.map((c) => moment(str(comp(b, c.message)?.at))).find(Boolean) ||
  moment(str(comp(b, 'delivered')?.at)) ||
  moment(str(comp(b, 'created')?.at)) || ''

/** Who a person is to a history: every row that wears one of their
 * addresses or numbers, and those addresses and numbers by channel. */
export type Reach = { eids: Eid[]; at: Map<Channel, string[]> }

/** What a person was sent and said back, oldest first, and who they are.
 * `kept` names the store holding each message from a named source. */
export type History = {
  rows: Bundle[]
  reach: Reach
  kept?: Map<Eid, string>
}

/** Who `handles` name, in every store: eids, addresses (with an `@`) or
 * numbers (starting `+`), in any mix, widened to every row wearing the same
 * address or number. */
export let reachOf = async (
  stores: Source[],
  handles: string[],
): Promise<Reach> => {
  let given = uniq(handles.map(str))
  let ids = given.filter((h) => !h.includes('@') && !h.startsWith('+'))
  let rows = ids.length
    ? (await Promise.all(stores.map((k) => {
      let fields = declared(k, 'on').map((c) => `${c.on}.${c.prop}`)
      return k.read(
        line`.entity.eid=${ids}&.fields=${['entity.eid', ...fields]}`,
      )
    }))).flat()
    : []
  let at = new Map(CHANNELS.map((c) => [
    c,
    uniq([
      ...given.filter((h) =>
        c.prop == 'address' ? h.includes('@') : h.startsWith('+')
      ),
      ...rows.map((b) => str(comp(b, c.on)?.[c.prop])),
    ]),
  ]))
  let wearers = await Promise.all(stores.map((k) => {
    let q = some(
      declared(k, 'on').filter((c) => at.get(c)!.length).map((c) =>
        line`.${sub(`${c.on}.${c.prop}` as Built)}=${at.get(c)!}`
      ),
    )
    return q ? k.read(line`${sub(q)}&.fields=entity.eid`) : []
  }))
  return {
    eids: uniq([...rows, ...wearers.flat()].map((b) => b.entity.eid)),
    at,
  }
}

/** Whether a letter's subject is one a sign-in or contact code is sent under.
 * An envelope that arrived, or left before `mail.sign_in`, says it no other
 * way. */
export let codeSubject = (title: string): boolean =>
  /^\d{6} is your (?:yaks\.app (?:contact )?code|.+ sign-in code)$/s
    .test(title)

let codeLetter = (b: Bundle) =>
  !!comp(b, 'mail') && (comp(b, 'mail')?.sign_in === true ||
    codeSubject(str(comp(b, 'doc')?.title)))

/** Whether the person wrote this message, rather than were sent it. */
export let fromThem = (b: Bundle, reach: Reach): boolean =>
  [...reach.at].some(([c, addrs]) =>
    addrs.includes(str(comp(b, c.message)?.from))
  )

/**
 * Everything a person was sent, and what they said back, oldest first, from
 * every store given: the last week of it, or back to the tenth-last message
 * sent to them if that is further. `handles` name the person (see
 * {@link reachOf}).
 */
export let sentTo = async (
  stores: Source | Source[],
  handles: string[],
  { now = new Date().toISOString(), days = 7, last = 10 }: Span = {},
): Promise<History> => {
  let all = [stores].flat()
  let reach = await reachOf(all, handles)
  // A person's whole correspondence can run to hundreds of letters, and the
  // history keeps a week or the last ten. So each store is read first for
  // what places a message in time and says who wrote it, and only the
  // messages kept are read whole, words and all.
  let light = async (k: Source): Promise<Bundle[]> => {
    let channels = declared(k)
    let q = some([
      ...reach.eids.length
        ? [line`.${sub(`${DELIVER}.to` as Built)}=${reach.eids}`]
        : [],
      ...channels.flatMap((c) => {
        let addrs = reach.at.get(c)!
        return addrs.length
          ? [
            line`.${sub(`${c.message}.to` as Built)}=${addrs}`,
            line`.${sub(`${c.message}.from` as Built)}=${addrs}`,
          ]
          : []
      }),
    ])
    let worn = some(channels.map((c) => line`.${sub(c.message as Built)}`))
    if (!q || !worn) return []
    return (await k.read(
      line`(${sub(q)})&(${sub(worn)})&.fields=${sub(fieldsOf(k, channels))}`,
    )).filter((b) => !codeLetter(b))
  }
  let placed = (await Promise.all(all.map(async (k) => {
    let rows = k.messages
      ? (await k.messages()).filter((b) => !codeLetter(b))
      : await light(k)
    return rows.map((b) => ({ k, b }))
  }))).flat()
  let byEid = new Map(placed.map((p) => [p.b.entity.eid, p]))
  let found = [...byEid.values()].sort((a, b) =>
    when(a.b).localeCompare(when(b.b))
  )
  let week = new Date(Date.parse(now) - days * 864e5).toISOString()
  let sent = found.filter((p) => !fromThem(p.b, reach))
  let from = sent.length <= last
    ? ''
    : [when(sent[sent.length - last].b), week].sort()[0]
  let kept = found.filter((p) => when(p.b) >= from)
  let whole = new Map<Eid, Bundle>()
  for (let k of all) {
    let here = kept.filter((p) => p.k == k)
    if (k.messages) {
      for (let { b } of here) whole.set(b.entity.eid, b)
      continue
    }
    let eids = here.map((p) => p.b.entity.eid)
    if (!eids.length) continue
    for (let b of await k.read(line`.entity.eid=${eids}&*`)) {
      if (!codeLetter(b)) whole.set(b.entity.eid, b)
    }
  }
  return {
    rows: kept.map((p) => whole.get(p.b.entity.eid)).filter((b) =>
      b != null
    ) as Bundle[],
    reach,
    kept: new Map(
      kept.flatMap((p) => p.k.name ? [[p.b.entity.eid, p.k.name]] : []),
    ),
  }
}

// What places a message in time ({@link when}) and says who wrote it
// ({@link fromThem}), on the channels a store keeps, among what its
// vocabulary declares.
let fieldsOf = ({ vocab }: Source, channels: Channel[]): Built =>
  [
    'entity.eid',
    ...channels.flatMap((c) => [`${c.message}.at`, `${c.message}.from`]),
    ...['delivered.at', 'created.at', 'mail.sign_in', 'doc.title'].filter(
      (f) => {
        let [c, p] = f.split('.')
        return !vocab || !!vocab.prop(c, p)
      },
    ),
  ].join(',') as Built

// FNV-1a, as eight hex digits: enough to tell one history from the next.
let fnv = (s: string): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** A history's mark: what a writer hands back as `seen` once they read it,
 * so a message arriving meanwhile shows them the history again. */
export let seal = ({ rows }: Pick<History, 'rows'>): string =>
  fnv(rows.map((b) => b.entity.eid).join(' '))

// A sealed token in a link (`?t=`) acts for whoever holds it, such as one that
// approves an act, so a writer reads the link without it.
let unsealed = (s: string) => s.replace(/([?&]t=)[\w.~%-]{16,}/g, '$1[omitted]')

/** One history as a writer reads it: each message's time, direction,
 * channel, id, sender, subject and words, oldest first. */
export let told = (
  { rows, reach }: History,
  id: (b: Bundle) => string = (b) => b.entity.eid,
): string =>
  rows.map((b) => {
    // Neither a letter nor a text is an alert, which a source read whole.
    let c = CHANNELS.find((c) => comp(b, c.message))
    let worn = c && comp(b, c.message)
    let from = str(worn?.from)
    let doc = comp(b, 'doc')
    let head = [
      when(b).slice(0, 16).replace('T', ' '),
      fromThem(b, reach) ? 'from them' : 'to them',
      `${c?.noun ?? 'alert'} ${id(b)}`,
      from && `from ${from}`,
      worn?.cut && 'went cut to fit',
      str(doc?.title),
    ].filter(Boolean).join(' · ')
    return `${head}\n${unsealed(str(doc?.body)).trim()}`
  }).join('\n\n')

/** Whether a writer has read this history: there is nothing in it, or they
 * handed back its {@link seal}. */
export let seen = (history: Pick<History, 'rows'>, said: unknown): boolean =>
  !history.rows.length || str(said) == seal(history)

/** What a send tool's `seen` parameter says. */
export let SEEN: { type: string; description: string } = {
  type: 'string',
  description:
    'Leave it out at first: the first call returns everything this person was sent in the last week (or their last 10 messages), on every channel, with their replies, and sends nothing. Read it, change or drop your message if it repeats something or crowds them, then call again with the seen mark it gave.',
}

/** What a send path answers instead of sending until the writer has read the
 * person's history: how to send it, the history, and the draft. The mark
 * leads, so a long history shortened to its first lines (@yaks/context's
 * preview) still shows it. */
export let review = (
  history: History,
  draft: string,
  id?: (b: Bundle) => string,
): string =>
  reviewing(
    history,
    'everything this person was sent in the last week (or their last 10 ' +
      'messages), with their replies, oldest first',
    told(history, id),
    draft,
  )

/** Show a history and draft before sending, with the same `seen` mark on
 * every channel. `scope` describes which messages the history contains. */
export let reviewing = (
  history: Pick<History, 'rows'>,
  scope: string,
  previous: string,
  draft: string,
): string =>
  [
    `Not sent yet. To send, call again with seen="${seal(history)}" once ` +
    `you have read what follows: ${scope}. If your message repeats ` +
    'something, crowds them, or answers what was already answered, change or drop it.',
    '',
    previous,
    '',
    '## Your draft',
    draft,
  ].join('\n')

/** The seen mark a {@link review} asks to be handed back, read from its
 * words; none when the words are not a review. A writer that has read the
 * history sends with it. */
export let markOf = (said: unknown): string | undefined =>
  String(said ?? '').match(/seen="(\w+)"/)?.[1]
