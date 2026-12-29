// What an agent may ask for here: the `@yaks/mail/tools` entry point — the
// implementations behind the `tool: true` declarations in ./vocab.json. Three
// commands a person runs all day, and one check.
//
// Reading and answering belong to the caller's attention. The shared
// subscription row keeps the thread's `opened` and `archived` marks apart from
// the letter's own state, and the inbox uses the same thread identity.
// Marks are refreshed atomically, so repeated actions receive a fresh time.
// A graph using these tools composes @yaks/notify and @yaks/kernel vocabulary.
//
// The sender is not this file's business. `mail send` and `mail reply` create
// a letter that asks to be sent (`deliver`), and ./effects.ts — built from the
// `sender` the config names beside this plugin — is what hands it to a
// transport and writes `delivered` or `bounced` back onto it. So a tool that
// writes mail never talks to a mail server, and a test replaces the whole of
// it with `{"via": "stash"}`.
//
// What is not checked in `mail check`, deliberately: whether each address this
// graph can create is deliverable at the MTA — the fleet's doctor read
// Cloudflare Email Routing's live rule set to determine that. That is a
// question about a zone somebody deployed, answered using a credential the
// server holds, and its answer is the same whatever graph is running; a
// package's check reads the graph its own components describe. A deployment
// that wants that check asks its provider, in its own deployment's check, and
// this package's `bounced{reason}` is what records the answer arriving the
// hard way.

import { type Bundle, type Comp, type Eid, type Graph, mint } from '@yaks/graph'
import { addressed, argsOf, who } from '@yaks/graph/call'
import { BODY, DOC, TITLE } from '@yaks/doc'
import { human } from '@yaks/id'
import { threadOf as attentionTarget } from '@yaks/notify'
import { ancestry, markAttention } from '@yaks/notify/attention'
import { absent, and, eq, every, list, present } from '@yaks/query'
import type { Finding } from '@yaks/tools'
import { CallError } from '@yaks/tools/errors'
import { checked } from '@yaks/tools/check'
import { said } from '@yaks/tools/result'
import type { Runs } from '@yaks/graph/tools'
import { type Attached, attachedTo } from '@yaks/blob/attachment'
import { carries, carrying, filesIn, sized } from './files.ts'
import { recipientOf } from './recipient.ts'
import { correspondence } from './sent-local.ts'
import { review, seen } from './sent.ts'
import { post } from './effects.ts'
import { DELIVER, EMAIL, MAIL } from './comp.ts'
import type { Options } from './options.ts'
import type { Host } from '@yaks/host'

let str = (v: unknown): string => v == null ? '' : String(v)

let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  b?.[name] as Comp | undefined

let prop = (c: Comp | undefined, k: string): string => str(c?.[k])

// One entity whole, by eid. Everything here works from the letter as it
// stands rather than from a patch, the way ./send.ts does.
let one = async (graph: Graph, eid: Eid): Promise<Bundle | undefined> =>
  (await graph.get([eid]))[0]

// The eid a recipient argument names, whatever form a person typed it in:
// `to` takes an address or an id, so it is not a declared reference the
// runner resolves the way it resolves `who`, `item`, `letter` and `about`
// (@yaks/tools).
let at = async (graph: Graph, said: unknown): Promise<Eid> =>
  (await addressed(graph, [str(said)]))[0]

// The letter an argument names, rejected unless it carries `mail`.
let letterIn = async (graph: Graph, said: unknown): Promise<Bundle> => {
  let found = await one(graph, str(said))
  if (!comp(found, MAIL)) {
    throw new CallError('letter', `not a letter: ${str(said)}`)
  }
  return found!
}

/** `Re:` derivation — shed however many `Re:`/`Fwd:` layers already piled up,
 * so a long thread does not grow a subject line. */
export let reSubject = (said: string): string =>
  `Re: ${said.replace(/^(\s*(re|fwd?):\s*)+/i, '').trim()}`

// Before a letter goes, its writer reads what its recipient was sent
// (./sent.ts): the first call answers with that history and the draft and
// sends nothing; the call that hands back the history's mark sends. A
// recipient made by this very call has no history.
let unseen = async (
  host: Pick<Host, 'correspondence'> | null | undefined,
  graph: Graph,
  call: Bundle,
  handles: string[],
  draft: string,
): Promise<Bundle[] | undefined> => {
  let history = await correspondence(
    graph,
    handles.filter((h) => !h.startsWith('$')),
    host,
  )
  return seen(history, argsOf(call).seen)
    ? undefined
    : [said(call, review(history, draft, human(graph.vocab)))]
}

let drafted = (
  to: string,
  subject: string,
  body: string,
  files: Attached[],
) => [`to ${to} · ${subject}`, ...enclosed(files), '', body].join('\n')

// A letter's files as a line each: what they are called, how big they are and
// where they open.
let enclosed = (files: Attached[] = []): string[] =>
  files.map((f) =>
    `attached ${f.name}${
      f.size == null ? '' : ` (${sized(f.size)})`
    } /blob/${f.address}`
  )

/** A letter's two sides as a reply to it sees them. An arrival — a letter
 * with a Message-ID that never asked to be sent; one of ours carries
 * `deliver`, and has a Message-ID too once the transport gave it one — is
 * answered at whom it says to answer, its Reply-To, else its author, and from
 * the address it was delivered to. Our own letter is answered to its
 * recipient, from the address it went out from. */
export let sides = (letter: Bundle): {
  /** whether it arrived here */
  arrived: boolean
  /** the far side: an arrival's address, or our letter's recipient's eid */
  far: string
  /** the address a reply goes from, this side of the thread */
  from: string
} => {
  let mail = comp(letter, MAIL)
  let deliver = comp(letter, DELIVER)
  let arrived = !!prop(mail, 'message_id') && !deliver
  return arrived
    ? {
      arrived,
      far: prop(mail, 'reply_address') || prop(mail, 'from'),
      from: prop(mail, 'to'),
    }
    : { arrived, far: prop(deliver, 'to'), from: prop(mail, 'from') }
}

// Whom an argument means: a string with an `@` is an address, anything else is
// an id.
let aimedAt = async (
  graph: Graph,
  said: string,
  domain?: string,
): Promise<{ to: Eid; made: Bundle[] }> =>
  said.includes('@')
    ? await recipientOf(graph, said, domain)
    : { to: await at(graph, said), made: [] }

/**
 * A letter's thread: up its one-parent `reply_to` chain, then down over
 * whatever answers anything already found. Each read is keyed by the letters
 * in hand, so a thread costs its own rows rather than every letter ever sent.
 */
export let threadOf = async (
  graph: Graph,
  letter: Bundle,
): Promise<Bundle[]> => {
  let found = await ancestry(graph, letter)
  let seen = new Set(found.map((b) => b.entity.eid))
  let refs = (rows: Bundle[]) => [
    ...new Set(
      rows.flatMap((b) => [
        b.entity.eid,
        prop(comp(b, MAIL), 'message_id'),
        prop(comp(b, 'notified'), 'message_id'),
      ]).filter(Boolean),
    ),
  ]
  for (let front = refs(found); front.length;) {
    let down = (await graph.read(
      and(eq(`${MAIL}.reply_to`, list(...front)), every()),
      { native: true },
    ))
      .filter((b) => !seen.has(b.entity.eid))
    for (let b of down) seen.add(b.entity.eid), found.push(b)
    front = refs(down)
  }
  // Chronological where the letters record a time, insertion order where they
  // do not — a sort that is stable either way rather than one that invents a
  // time.
  return found.sort((a, b) =>
    prop(comp(a, MAIL), 'at').localeCompare(prop(comp(b, MAIL), 'at'))
  )
}

// Resolve the caller and thread through the shared policy before touching
// attention. A mail target aimed at the caller is an address, not a thread.
let attentionOf = async (
  graph: Graph,
  call: Bundle,
  thread: Bundle[],
  letter: Bundle,
) => {
  let actor = str(who(call)?.by)
  if (!actor) {
    throw new CallError(
      'who',
      'nobody is asking — mail attention needs a caller',
    )
  }
  let [person] = await graph.get([actor])
  let rows = thread.map((b) => ({
    eid: b.entity.eid,
    comps: b as Record<string, Comp>,
  }))
  let byId = new Map(rows.map((r) => [r.eid, r]))
  for (let r of rows) {
    for (let id of [r.comps.mail?.message_id, r.comps.notified?.message_id]) {
      if (id) byId.set(str(id), r)
    }
  }
  let target = attentionTarget({
    eid: letter.entity.eid,
    comps: letter as Record<string, Comp>,
  }, {
    actor,
    scope: person?.project ? actor : undefined,
    session: person?.session ? actor : undefined,
  }, byId)
  let [subscription] = await graph.read(and(
    eq('subscription.actor', actor),
    eq('subscription.target', target),
    every(),
  ))
  return { actor, target, subscription }
}

// One letter as a line: who it is from, what it is about, and whether it has
// been read — `●` unread, `·` read, `×` archived, the way a mail client does.
let line = (
  id: (b: Bundle) => string,
  attention?: Bundle,
  files?: Map<Eid, Attached[]>,
) =>
(b: Bundle): string => {
  let mail = comp(b, MAIL)
  let at = prop(mail, 'at') || prop(comp(b, 'created'), 'at')
  let marked = (name: string) => {
    let mark = comp(attention, name)
    return !!mark && (!mark.at || str(mark.at) >= at)
  }
  let dot = marked('archived') ? '×' : marked('opened') ? '·' : '●'
  let who = prop(mail, 'from')
  return `${dot} ${id(b)}${who ? ` ${who}` : ''} — ${
    prop(comp(b, DOC), TITLE) || '(no subject)'
  }${(files?.get(b.entity.eid) ?? []).map((f) => ` [${f.name}]`).join('')}`
}

// One letter whole: the envelope a person reads, then the words, then the rest
// of the thread with this one marked.
let page = (
  id: (b: Bundle) => string,
  letter: Bundle,
  thread: Bundle[],
  attention?: Bundle,
  files?: Map<Eid, Attached[]>,
) => {
  let mail = comp(letter, MAIL)
  let doc = comp(letter, DOC)
  let said = [
    `# ${prop(doc, TITLE) || '(no subject)'}`,
    [
      prop(mail, 'from') && `from ${prop(mail, 'from')}`,
      prop(mail, 'to') && `to ${prop(mail, 'to')}`,
      prop(mail, 'at'),
      mail?.verified === false && 'UNSIGNED',
    ].filter(Boolean).join(' · '),
    ...enclosed(files?.get(letter.entity.eid)),
    '',
    prop(doc, BODY),
  ]
  if (thread.length > 1) {
    said.push(
      '',
      '## Thread',
      ...thread.map((t) =>
        `${t.entity.eid == letter.entity.eid ? '▶' : ' '} ${
          line(id, attention, files)(t)
        }`
      ),
    )
  }
  return said.join('\n')
}

/** The implementations of the tools ./vocab.json declares. A factory, like
 * every other entry point in these packages: the domain is what an address a
 * person typed is canonicalized against before the address book is queried,
 * into the same form the canonicalizer stored it in (./plugin.ts). Everything
 * else a handler needs arrives on the call it is handed. */
export let runs = (
  host?: Pick<Host, 'senders' | 'correspondence'> | null,
  options: Options = {},
): Runs => ({
  // Reading is the mark, so this writes. The prose is the result; the `opened`
  // patch is what keeps a second call from reporting it as unread.
  mail_show: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let letter = await letterIn(graph, args.letter)
    let thread = await threadOf(graph, letter)
    let attention = await attentionOf(graph, call, thread, letter)
    let files = carries(graph.vocab)
      ? await attachedTo(graph, thread.map((b) => b.entity.eid))
      : undefined
    return [
      ...await markAttention(
        graph,
        attention.actor,
        attention.target,
        'opened',
      ),
      said(
        call,
        page(
          human(graph.vocab),
          letter,
          thread,
          attention.subscription,
          files,
        ),
      ),
    ]
  },

  // The reply goes to the far side ({@link sides}) and never to a fallback
  // between an arrival's and ours: the wrong choice here is this graph's own
  // address, so a reply that quietly went there would look sent without
  // being sent.
  mail_reply: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let letter = await letterIn(graph, args.letter)
    let { arrived, far: answered, from } = sides(letter)
    let far = arrived
      ? await recipientOf(graph, answered, options.domain)
      : { to: answered, made: [] as Bundle[] }
    if (!far.to) {
      throw new CallError(
        'reply',
        'cannot reply: that letter names nobody to answer — send a fresh mail',
      )
    }
    let title = reSubject(prop(comp(letter, DOC), TITLE))
    let files = await filesIn(graph, args.attachments)
    let held = await unseen(
      host,
      graph,
      call,
      [far.to, answered],
      drafted(answered, title, str(args.body), files),
    )
    if (held) return held
    let attention = arrived
      ? await attentionOf(graph, call, await threadOf(graph, letter), letter)
      : undefined
    // A file's row is named by its letter, so a letter with files has its eid
    // now; any other is named as it lands.
    let eid = files.length ? mint() : '$reply'
    return [
      ...far.made,
      {
        entity: { eid },
        [DOC]: {
          [TITLE]: title,
          [BODY]: str(args.body),
        },
        // No `target`: on an arrival that property holds whom the letter was
        // routed to (./arrive.ts), which is this side of the thread — carrying
        // it forward would file our own answer as one more letter to us.
        // `reply_to` is what threads a reply, and it is enough.
        [MAIL]: { ...(from ? { from } : {}), reply_to: letter.entity.eid },
        [DELIVER]: { to: far.to },
      },
      ...carrying(eid, files),
      // Answering an arrival puts its thread away: a thread you have replied
      // to is not one waiting on you. Only an arrival — following up on your
      // own letter left nothing waiting, so there is nothing to put away.
      ...(attention
        ? await markAttention(
          graph,
          attention.actor,
          attention.target,
          'archived',
        )
        : []),
    ]
  },

  // A letter goes out from the address of what it is about, so the answer
  // comes back to that: a project's letter from the project's address. Where
  // that has none, from whoever is asking.
  mail_send: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let far = await aimedAt(graph, str(args.to), options.domain)
    if (!far.to) {
      throw new CallError('to', 'a letter needs somebody to go to — say --to')
    }
    let target = str(args.about)
    let address = async (eid: string) =>
      eid ? prop(comp(await one(graph, eid), EMAIL), 'address') : ''
    let from = args.from != null
      ? str(args.from)
      : options.from?.() || await address(target) ||
        await address(str(who(call)?.by))
    if (!from) {
      throw new CallError(
        'from',
        'a letter needs a from address — say --from, or send it about ' +
          'something with an `email.address`, or give whoever is asking one',
      )
    }
    let files = await filesIn(graph, args.attachments)
    let held = await unseen(
      host,
      graph,
      call,
      [far.to, str(args.to)],
      drafted(str(args.to), str(args.subject), str(args.body), files),
    )
    if (held) return held
    let eid = files.length ? mint() : '$letter'
    return [
      ...far.made,
      {
        entity: { eid },
        [DOC]: {
          [TITLE]: str(args.subject),
          [BODY]: str(args.body),
        },
        [MAIL]: { from, ...(target ? { target } : {}) },
        [DELIVER]: { to: far.to },
      },
      ...carrying(eid, files),
    ]
  },

  mail_check: async (call, graph) => {
    // An arrival is a letter with a Message-ID that never asked to be sent
    // (see `sides`), and one with no sender has nobody to answer.
    let orphans = await graph.read(
      and(
        present(`${MAIL}.message_id`),
        absent(DELIVER),
        absent(`${MAIL}.from`),
        every(),
      ),
    )
    let id = human(graph.vocab)
    let found = orphans.map((b): Finding => ({
      level: 'fail',
      text: `${id(b)} arrived with no sender — a reply has nowhere to go`,
    }))
    // And the other direction: a transport this server could not build leaves
    // outbound letters sitting in the graph. Missing config never stops the
    // server from starting (./effects.ts), so this is where it is reported.
    let { waiting } = options.sender
      ? post(options.sender, host)
      : { waiting: undefined }
    if (waiting) {
      found.push({
        level: 'warn',
        text: `nothing is being sent — ${waiting}. What is written meanwhile ` +
          `waits in the graph`,
      })
    }
    return checked(
      call.entity.eid,
      'every letter that arrived carries a sender, and this server can send',
      found,
    )
  },
})
