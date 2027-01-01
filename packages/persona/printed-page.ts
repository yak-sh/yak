/**
 * A persona as an agent is given it, to read and to change: the page a
 * persona opens on at the desk (`Context`). The text is the one `voice`
 * prints for a session wearing it, composed by `wear` over what the page
 * holds, and drawn in the parts `printed` splits it into (./voice.ts), so
 * what shows in full is what an agent gets in full and a Read shows as the
 * one line it is given. It renders as Markdown on a sheet
 * (@yaks/ui `Printed`), with the exact source available separately; everything the page says about it (what each part
 * costs, where it came from, what it holds up, its controls) is in the
 * margin beside it, in the page's own type.
 *
 * Above it: what the whole costs, and a bar of its parts by what each costs
 * (@yaks/ui `Shares`), each a link down to its part.
 *
 * A change is a proposal, never a write to what agents wear: Edit opens the
 * part's words to type over, kept as the person's draft, and Save writes a
 * proposal, @yaks/trial's `variant{body, sets}` with @yaks/kernel's
 * `proposed` and a `doc{title}`: its body the whole persona as it would be
 * printed, its sets the rows adopting it writes (the part's new words, or,
 * for Remove, the `contains` taken off the edge that says it). A proposal
 * shows under each part its sets touch, as a diff, until it is decided or
 * withdrawn; trialing and adopting one are @yaks/trial's. Nothing an agent is
 * given moves until one is adopted.
 *
 * Each part's margin says what it holds up: the corrections it was written
 * for (`miss{needed}`, @yaks/memory), and the behaviors it `shapes`
 * (@yaks/trial), where what the trials say of it is drawn.
 *
 * @module
 */

import { createElement as h, type JSX, type ReactNode } from 'react'
import * as ui from '@yaks/ui'
import { disclosed, disclosureAt, isOpen, useDraft, useHost } from '@yaks/ux'
import {
  type Answer,
  type Bundle,
  type Io,
  type Props,
  useReading,
} from '@yaks/inspect'
import { mint } from '@yaks/graph/identity'
import { human } from '@yaks/id'
import {
  blocks,
  parse,
  reactNode,
  useHost as useMarkdownHost,
} from '@yaks/markdown'
import { EDGE, relations } from '@yaks/edge'
import { PERSONA } from './comp.ts'
import {
  bodyIn,
  changed,
  type Listed,
  type Printed,
  printed,
  type Said,
  voice,
  type Worn,
} from './voice.ts'
import { CONTAINS, wear } from './worn.ts'

/** A text's cost in tokens, at four characters a token, as @yaks/trial
 * counts what is put in front of an agent. */
/// cost('a'.repeat(9)) -> 3
export let cost = (text: string): number => Math.ceil(text.length / 4)

let Prose = (
  { text, links }: { text: string; links?: Map<string, string> },
) => {
  let host = useMarkdownHost()
  return h(
    ui.Printed.Prose,
    {},
    ...blocks(
      parse(text, { breaks: false }),
      reactNode,
      { ...host, refs: (id) => links?.get(id) ?? host.refs?.(id) },
    ),
  )
}

let listedText = ({ head, lines }: Listed) =>
  `${head}\n\n${lines.map((s) => s.text).join('\n')}`

let ListedProse = ({ io, list }: { io: Io; list: Listed }) => {
  let id = human(io.vocab)
  let links = new Map(list.lines.map(({ b }) => [id(b), io.link(b.entity.eid)]))
  return h(Prose, { text: listedText(list), links })
}

/** How many corrections, proposals and links a persona's page reads. */
export let SHELF = 5000

type Comp = Record<string, unknown>
let str = (b: Bundle | undefined, name: string, prop: string): string => {
  let v = (b?.[name] as Comp | undefined)?.[prop]
  return typeof v == 'string' ? v : ''
}
let rows = (a?: Answer): Bundle[] => a?.rows ?? []
let body = (b: Bundle): string =>
  str(b, 'doc', 'body') || str(b, 'content', 'body')
let count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n == 1 ? one : many}`

/** Whether a proposal still waits: proposed, and not yet decided. */
export let waiting = (b: Bundle): boolean => !!b.proposed && !b.decided

/** What a proposal would do to one part: give it new words, or take it out
 * (`words` absent). */
export type Change = { proposal: Bundle; words?: string }

/** The proposal that gives `part` new `words`, or, given the `edge` that
 * contains it and no words, takes it out: its body the whole persona as it
 * would be printed (`say`), its sets the rows adopting it writes. */
/// let doc = (eid: string, body: string) => ({ entity: { eid }, doc: { title: eid, body } })
/// let worn = { persona: doc('p', 'P'), contains: [doc('a', 'A')], names: [], topics: [], tools: [], queries: [], goals: [] }
/// let say = (w: typeof worn) => [w.persona, ...w.contains].map((b) => b.doc.body).join('|')
/// let edit = proposal({ eid: 'n', title: 'Edit a', worn, part: 'a', words: 'B', say })
/// [edit.variant, edit.proposed, edit.doc] -> [{ body: 'P|B', sets: [{ entity: { eid: 'a' }, doc: { body: 'B' } }] }, {}, { title: 'Edit a' }]
/// proposal({ eid: 'n', title: 'Remove a', worn, part: 'a', edge: 'e', say }).variant -> { body: 'P', sets: [{ entity: { eid: 'e' }, contains: null }] }
export let proposal = (o: {
  eid: string
  title: string
  worn: Worn
  part: string
  words?: string
  edge?: string
  say: (w: Worn) => string
}): Bundle => {
  let b = [o.worn.persona, ...o.worn.contains].find((b) =>
    b.entity.eid == o.part
  )
  let sets = o.words != null
    ? [{ entity: { eid: o.part }, [b ? bodyIn(b) : 'doc']: { body: o.words } }]
    : [{ entity: { eid: o.edge }, [CONTAINS]: null }]
  return {
    entity: { eid: o.eid },
    variant: { body: o.say(changed(o.worn, o.part, o.words)), sets },
    proposed: {},
    doc: { title: o.title },
  }
}

/** What each waiting proposal would do to the parts its sets touch, by
 * part: new words where a set gives a part's text, and out where it takes
 * `contains` off an edge `edges` says leads to a part. */
/// let p = { entity: { eid: 'n' }, variant: { sets: [{ entity: { eid: 'a' }, doc: { body: 'B' } }, { entity: { eid: 'e' }, contains: null }] }, proposed: {} }
/// let got = changes([p], new Map([['e', 'c']]))
/// [got.get('a')?.[0].words, got.get('c')?.[0].words, got.has('c')] -> ['B', undefined, true]
export let changes = (
  proposals: Bundle[],
  edges: Map<string, string>,
): Map<string, Change[]> => {
  let out = new Map<string, Change[]>()
  let add = (part: string, c: Change) =>
    out.set(part, [...out.get(part) ?? [], c])
  for (let p of proposals.filter(waiting)) {
    let sets = (p.variant as { sets?: unknown } | undefined)?.sets
    for (let set of Array.isArray(sets) ? sets as Bundle[] : []) {
      let eid = set?.entity?.eid
      if (!eid) continue
      let text = ((set.doc ?? set.content) as Comp | undefined)?.body
      if (typeof text == 'string') add(eid, { proposal: p, words: text })
      else if (set[CONTAINS] === null && edges.has(eid)) {
        add(edges.get(eid)!, { proposal: p })
      }
    }
  }
  return out
}

/** Where the person's words for a part's proposal are kept as a draft. */
export let draftAt = (persona: string, part: string): string =>
  `context:propose|${persona}|${part}`

// The page entity saying whether a part's editor, or a Read, is open.
let openAt = (persona: string, what: string, eid: string) =>
  disclosureAt(`context|${what}|${persona}|${eid}`)

type Around = {
  /** what each waiting proposal would do, by the part it touches */
  proposals: Map<string, Change[]>
  /** the edge that contains each part, by the part's eid */
  holder: Map<string, string>
  /** how many corrections name each part as what the agent lacked */
  missed: Map<string, number>
  /** the behaviors each part shapes, by the part's eid */
  shapes: Map<string, Bundle[]>
}

type Page = Around & { io: Io; persona: string; worn?: Worn; total: number }

/** What the page asks around a persona's parts: the edges containing them,
 * the proposals waiting, the corrections naming them and the behaviors they
 * shape. */
let useAround = (io: Io, worn: Worn | undefined, eids: string[]): Around => {
  let tags = relations(io.vocab)
  let list = eids.join(',')
  let speakers = worn
    ? [worn.persona, ...worn.contains].filter((b) => b[PERSONA])
      .map((b) => b.entity.eid)
    : []
  let got = io.ask({
    ...speakers.length && tags[CONTAINS]
      ? {
        holding: `.${EDGE}.from=${speakers.join(',')}&.${
          tags[CONTAINS]
        }&.fields=${EDGE}&.limit=${SHELF}`,
      }
      : {},
    ...io.vocab.comp('variant') && io.vocab.comp('proposed')
      ? { proposals: `.variant&.proposed&!decided&*&.limit=${SHELF}` }
      : {},
    ...eids.length && io.vocab.comp('miss')
      ? { missed: `.miss.needed=${list}&.fields=miss&.limit=${SHELF}` }
      : {},
    ...eids.length && tags.shapes
      ? {
        shapes: `.${EDGE}.from=${list}&.${tags.shapes}&.fields=${EDGE}` +
          `&.limit=${SHELF}`,
      }
      : {},
  })
  let holder = new Map<string, string>()
  let edges = new Map<string, string>()
  for (let e of rows(got.holding)) {
    let to = str(e, EDGE, 'to')
    if (!holder.has(to)) holder.set(to, e.entity.eid)
    edges.set(e.entity.eid, to)
  }
  let shaped = rows(got.shapes)
  let behaviors = [...new Set(shaped.map((e) => str(e, EDGE, 'to')))]
  let named = io.ask(
    behaviors.length
      ? { behaviors: `.entity.eid=${behaviors.join(',')}&.fields=doc.title` }
      : {},
  ).behaviors
  let by = new Map(rows(named).map((b) => [b.entity.eid, b]))
  let shapes = new Map<string, Bundle[]>()
  for (let e of shaped) {
    let b = by.get(str(e, EDGE, 'to'))
    let from = str(e, EDGE, 'from')
    if (b) shapes.set(from, [...shapes.get(from) ?? [], b])
  }
  let missed = new Map<string, number>()
  for (let m of rows(got.missed)) {
    let needed = str(m, 'miss', 'needed')
    missed.set(needed, (missed.get(needed) ?? 0) + 1)
  }
  return {
    proposals: changes(rows(got.proposals), edges),
    holder,
    missed,
    shapes,
  }
}

/** Where a part came from, in a line: whose words, and what they were
 * about. */
let Source = (
  { io, b, own }: { io: Io; b: Bundle; own: boolean },
): ReactNode => {
  let by = str(b, 'feedback', 'by')
  let context = str(b, 'memory', 'context')
  let what = own
    ? 'its own words'
    : b[PERSONA]
    ? 'a persona it carries'
    : by
    ? `${io.name(by)}’s correction`
    : b.memory
    ? 'a memory'
    : 'a document'
  return [
    h(
      ui.Printed.Fact,
      { key: 'source', 'data-source': '' },
      h(
        ui.Id,
        { href: io.link(b.entity.eid), title: 'Open the original' },
        io.id(b),
      ),
      what,
    ),
    context
      ? h(ui.Printed.Fact, { key: 'why', mod: 'why', title: context }, context)
      : null,
  ]
}

/** What a part holds up: the corrections it was written for, and the
 * behaviors it shapes, each where what the trials say of it goes. */
let Holds = (
  { io, eid, missed, shapes }: {
    io: Io
    eid: string
    missed: number
    shapes: Bundle[]
  },
) =>
  h(
    ui.Printed.Fact,
    { 'data-holds': eid },
    missed
      ? h(
        'a',
        { href: io.find(`.miss.needed=${eid}`) },
        count(missed, 'correction'),
        ' needed it',
      )
      : null,
    ...shapes.map((b) =>
      h(
        'a',
        {
          key: b.entity.eid,
          href: io.link(b.entity.eid),
          'data-behavior': b.entity.eid,
        },
        str(b, 'doc', 'title'),
      )
    ),
    h(ui.State, {}, shapes.length ? 'Not trialed' : 'No behavior mapped'),
  )

/** The words a part is to become, beside what it says now. */
let Proposed = (
  { io, now, c, onWithdraw }: {
    io: Io
    now: string
    c: Change
    onWithdraw: () => void
  },
) => {
  let by = str(c.proposal, 'proposed', 'by')
  let words = c.words
  return h(
    ui.Printed.Proposal,
    { 'data-proposal': c.proposal.entity.eid },
    h(
      ui.Printed.Label,
      {},
      words != null ? 'Proposed edit' : 'Proposed: take it out',
      by ? ` · ${io.name(by)}` : '',
      ` · ${words != null ? cost(words) - cost(now) : -cost(now)} tokens`,
    ),
    words != null
      ? h(ui.Diff, { before: now, after: words, context: 1 })
      : null,
    io.edits
      ? h(ui.Button, {
        type: 'button',
        mod: 'quiet',
        'data-withdraw': c.proposal.entity.eid,
        onClick: onWithdraw,
      }, 'Withdraw')
      : null,
  )
}

/** A part's words opened to type over: kept as the person's draft, saved as
 * a proposal. */
let Editor = (
  { page, b, now, close }: {
    page: Page
    b: Bundle
    now: string
    close: () => void
  },
) => {
  let { drafts } = useHost()
  let at = draftAt(page.persona, b.entity.eid)
  let typed = useDraft(at)
  let words = typed || now
  let save = () => {
    if (!page.worn) return
    void page.io.apply([proposal({
      eid: mint(),
      title: `Edit ${page.io.id(b)} in ${
        str(page.worn.persona, 'doc', 'title')
      }`,
      worn: page.worn,
      part: b.entity.eid,
      words: words.trim(),
      say: voice(page.io.vocab),
    })])
    drafts.spend(at)
    close()
  }
  return h(
    ui.Printed.Proposal,
    { 'data-editing': b.entity.eid },
    h(ui.Printed.Label, {}, `Editing · ${cost(words) - cost(now)} tokens`),
    h(ui.Field, {
      lines: true,
      name: 'words',
      'aria-label': `new words for ${str(b, 'doc', 'title')}`,
      placeholder: 'What the agent should be told instead…',
      value: words,
      onInput: (ev: Event) =>
        drafts.type(at, (ev.currentTarget as HTMLTextAreaElement).value),
    }),
    h(
      ui.Form.Actions,
      {},
      h(ui.Button, {
        type: 'button',
        mod: 'go',
        'data-save': b.entity.eid,
        disabled: words.trim() == now.trim(),
        onClick: save,
      }, 'Save proposal'),
      h(ui.Button, {
        type: 'button',
        mod: 'quiet',
        onClick: () => {
          drafts.spend(at)
          close()
        },
      }, 'Cancel'),
    ),
  )
}

/** One part said in full: its printed words on the sheet, and its margin. */
let Part = (
  { page, s, own }: { page: Page; s: Said; own: boolean },
): JSX.Element => {
  let { io, persona, worn, proposals, missed, shapes, total } = page
  let eid = s.b.entity.eid
  let state = openAt(persona, 'edit', eid)
  let editing = isOpen(io.state(state))
  let open = (to: boolean) =>
    io.set([disclosed({ entity: { eid: state } }, to)])
  let now = body(s.b).trim()
  let waits = proposals.get(eid) ?? []
  let gone = waits.some((c) => c.words == null)
  let edge = page.holder.get(eid)
  let proposes = io.edits && !!worn && !!io.vocab.comp('variant')
  let tokens = cost(s.text)
  let remove = () =>
    worn && edge && void io.apply([proposal({
      eid: mint(),
      title: `Remove ${io.id(s.b)} from ${str(worn.persona, 'doc', 'title')}`,
      worn,
      part: eid,
      edge,
      say: voice(io.vocab),
    })])
  return h(
    ui.Printed.Part,
    {
      id: `part-${eid}`,
      'data-part': eid,
      mod: gone ? 'gone' : waits.length ? 'pending' : undefined,
    },
    h(Prose, { text: s.text }),
    ...waits.map((c) =>
      h(Proposed, {
        key: c.proposal.entity.eid,
        io,
        now,
        c,
        onWithdraw: () =>
          void io.apply([{
            entity: { eid: c.proposal.entity.eid },
            $delete: true,
          }]),
      })
    ),
    editing ? h(Editor, { page, b: s.b, now, close: () => open(false) }) : null,
    h(
      ui.Printed.Margin,
      {},
      h(
        ui.Printed.Fact,
        {},
        h('strong', { 'data-cost': tokens }, count(tokens, 'token')),
        `${Math.round(tokens / Math.max(1, total) * 100)}% of the whole`,
      ),
      h(Source, { io, b: s.b, own }),
      h(Holds, {
        io,
        eid,
        missed: missed.get(eid) ?? 0,
        shapes: shapes.get(eid) ?? [],
      }),
      proposes && !editing
        ? h(
          ui.Printed.Fact,
          { 'data-controls': '' },
          h(ui.Button, {
            type: 'button',
            mod: 'quiet',
            'data-edit': eid,
            onClick: () => open(true),
          }, 'Edit'),
          own || !edge ? null : h(ui.Button, {
            type: 'button',
            mod: 'quiet',
            'data-remove': eid,
            disabled: gone,
            onClick: remove,
          }, 'Remove'),
        )
        : null,
    ),
  )
}

/** One Read, the line an agent is given; pressed, what it names opens under
 * it, marked as not given. */
let ReadLine = ({ page, s }: { page: Page; s: Said }): ReactNode => {
  let { io, persona } = page
  let eid = s.b.entity.eid
  let state = openAt(persona, 'read', eid)
  let open = isOpen(io.state(state))
  return [
    h(ui.Printed.Line, {
      key: `line-${eid}`,
      type: 'button',
      mod: open ? 'open' : undefined,
      'aria-expanded': open,
      'data-read': eid,
      onClick: () => io.set([disclosed({ entity: { eid: state } }, !open)]),
    }, s.text),
    open
      ? h(
        ui.Printed.Peek,
        { key: `peek-${eid}`, 'data-peek': eid },
        h(
          ui.Printed.Label,
          {},
          `Not given: an agent sees only the title, and opens it when its work needs it (${
            count(cost(body(s.b)), 'token')
          }). `,
          h('a', { href: io.link(eid) }, 'Open'),
        ),
        body(s.b),
      )
      : null,
  ]
}

/** The Reads, as printed: their heading, then a line each. */
let Reads = (
  { page, reads }: { page: Page; reads: NonNullable<Printed['reads']> },
) => {
  let tokens = cost([reads.head, ...reads.lines.map((l) => l.text)].join('\n'))
  return h(
    ui.Printed.Part,
    { id: 'part-reads', 'data-part': 'reads' },
    h(Prose, { text: reads.head }),
    ...reads.lines.map((s) => h(ReadLine, { key: s.b.entity.eid, page, s })),
    h(
      ui.Printed.Margin,
      {},
      h(
        ui.Printed.Fact,
        {},
        h('strong', { 'data-cost': tokens }, count(tokens, 'token')),
      ),
      h(
        ui.Printed.Fact,
        {},
        `${
          count(reads.lines.length, 'Read')
        }, by title only. Open one to see what it names.`,
      ),
    ),
  )
}

/** The glossary, as printed: its heading, then a line a topic, each line a
 * link to the topic it names. */
let Topics = (
  { page, topics }: { page: Page; topics: NonNullable<Printed['topics']> },
) => {
  let tokens = cost(
    [topics.head, ...topics.lines.map((l) => l.text)].join('\n'),
  )
  return h(
    ui.Printed.Part,
    { id: 'part-topics', 'data-part': 'topics' },
    h(ListedProse, { io: page.io, list: topics }),
    h(
      ui.Printed.Margin,
      {},
      h(
        ui.Printed.Fact,
        {},
        h('strong', { 'data-cost': tokens }, count(tokens, 'token')),
      ),
      h(
        ui.Printed.Fact,
        {},
        `${
          count(topics.lines.length, 'topic')
        }, each by its cover. Edit a topic's cover to change its line.`,
      ),
    ),
  )
}

/** The goals, as printed: their heading, then a line each, each line a link
 * to the goal it says. */
let Goals = (
  { page, goals }: { page: Page; goals: NonNullable<Printed['goals']> },
) => {
  let tokens = cost([goals.head, ...goals.lines.map((l) => l.text)].join('\n'))
  return h(
    ui.Printed.Part,
    { id: 'part-goals', 'data-part': 'goals' },
    h(ListedProse, { io: page.io, list: goals }),
    h(
      ui.Printed.Margin,
      {},
      h(
        ui.Printed.Fact,
        {},
        h('strong', { 'data-cost': tokens }, count(tokens, 'token')),
      ),
      h(
        ui.Printed.Fact,
        {},
        `${
          count(goals.lines.length, 'open goal')
        } of the projects it runs, read each time it is worn.`,
      ),
    ),
  )
}

/** The whole text, by its parts, as a bar. */
let Bar = (
  { page, said, topics, goals, reads }: {
    page: Page
    said: Said[]
    topics?: Printed['topics']
    goals?: Printed['goals']
    reads?: Printed['reads']
  },
) =>
  h(
    ui.Shares,
    { 'aria-label': 'what each part costs', 'data-shares': '' },
    ...said.map((s, i) => {
      let eid = s.b.entity.eid
      let waits = page.proposals.get(eid) ?? []
      return h(ui.Shares.Share, {
        key: eid,
        i,
        href: `#part-${eid}`,
        share: cost(s.text) / Math.max(1, page.total),
        label: `${page.io.id(s.b)} ${str(s.b, 'doc', 'title')}: ${
          count(cost(s.text), 'token')
        }`,
        mod: waits.some((c) => c.words == null)
          ? 'gone'
          : waits.length
          ? 'pending'
          : undefined,
      })
    }),
    topics
      ? h(ui.Shares.Share, {
        key: 'topics',
        i: said.length + (goals ? 1 : 0) + (reads ? 1 : 0),
        href: '#part-topics',
        share: cost(topics.lines.map((l) => l.text).join('\n')) /
          Math.max(1, page.total),
        label: `Topics: ${count(topics.lines.length, 'line')}`,
      })
      : null,
    goals
      ? h(ui.Shares.Share, {
        key: 'goals',
        i: said.length,
        href: '#part-goals',
        share: cost(goals.lines.map((l) => l.text).join('\n')) /
          Math.max(1, page.total),
        label: `Goals: ${count(goals.lines.length, 'line')}`,
      })
      : null,
    reads
      ? h(ui.Shares.Share, {
        key: 'reads',
        i: said.length + (goals ? 1 : 0),
        href: '#part-reads',
        share: cost(reads.lines.map((l) => l.text).join('\n')) /
          Math.max(1, page.total),
        label: `Reads: ${count(reads.lines.length, 'title')}`,
      })
      : null,
  )

type Composed = { worn?: Worn; text: string; parts?: Printed }

/** A persona as an agent is given it: the whole, by its parts, each with
 * its margin. */
export let PrintedPersona = ({ e, io }: Props): JSX.Element => {
  let persona = e.entity.eid
  let { value, ready } = useReading(io, (r): Composed => {
    let worn = wear(r, io.vocab)(persona) as Worn | undefined
    return worn
      ? { worn, text: voice(io.vocab)(worn), parts: printed(io.vocab)(worn) }
      : { text: '' }
  })
  let said = value.parts?.said ?? []
  let topics = value.parts?.topics
  let goals = value.parts?.goals
  let reads = value.parts?.reads
  let around = useAround(
    io,
    value.worn,
    [...said, ...reads?.lines ?? []].map((s) => s.b.entity.eid),
  )
  let total = cost(value.text)
  let page: Page = { io, persona, worn: value.worn, total, ...around }
  let pending = new Set(
    [...around.proposals.values()].flat().map((c) => c.proposal.entity.eid),
  ).size
  let project = str(e, PERSONA, 'home')
  let sourceAt = openAt(persona, 'source', persona)
  let source = isOpen(io.state(sourceAt))
  return h(
    'article',
    { 'data-printed': persona },
    h(
      ui.Head,
      {},
      h(ui.Head.Title, {}, str(e, 'doc', 'title') || io.id(e)),
      h(
        ui.Head.Sub,
        {},
        project ? `Works for ${io.name(project)}. ` : '',
        'Instructions an agent receives. Edit a part to propose a change; agents receive the change only after the proposal is adopted.',
      ),
      ready
        ? h(
          ui.Head.Facts,
          { 'data-facts': '' },
          count(total, 'token'),
          `${count(said.length, 'part')} in full`,
          ...topics ? [count(topics.lines.length, 'topic')] : [],
          ...goals ? [count(goals.lines.length, 'goal')] : [],
          ...reads ? [count(reads.lines.length, 'Read')] : [],
          ...pending ? [count(pending, 'proposal') + ' waiting'] : [],
        )
        : null,
      ready
        ? h(
          ui.Head.Facts,
          {},
          h(ui.Button, {
            type: 'button',
            mod: 'quiet',
            'data-persona-source': '',
            onClick: () =>
              io.set([disclosed({ entity: { eid: sourceAt } }, !source)]),
          }, source ? 'Show rendered Markdown' : 'Show Markdown source'),
        )
        : null,
    ),
    !ready && !said.length ? h(ui.Loading, {}) : source
      ? h(
        ui.Body,
        { mod: 'source' },
        h(ui.Body.Source, { 'data-persona-text': '' }, value.text),
      )
      : h(
        ui.Stack,
        {},
        h(Bar, { page, said, topics, goals, reads }),
        h(
          ui.Printed,
          {},
          h(
            ui.Printed.Sheet,
            {},
            ...said.flatMap((s, i) => [
              i ? h(ui.Printed.Rule, { key: `rule-${i}` }) : null,
              h(Part, { key: s.b.entity.eid, page, s, own: i == 0 }),
              !i && topics
                ? [
                  h(ui.Printed.Rule, { key: 'rule-topics' }),
                  h(Topics, { key: 'topics', page, topics }),
                ]
                : null,
            ]),
            goals
              ? [
                h(ui.Printed.Rule, { key: 'rule-goals' }),
                h(Goals, { key: 'goals', page, goals }),
              ]
              : null,
            reads
              ? [
                h(ui.Printed.Rule, { key: 'rule-reads' }),
                h(Reads, { key: 'reads', page, reads }),
              ]
              : null,
          ),
        ),
      ),
  )
}
