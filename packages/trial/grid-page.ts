/**
 * The Trials page, as the browsing app draws it in a browser and a terminal:
 * every attempt a trial returned, by skill (or round), then by case and the inputs it
 * ran with (./grid.ts), with how many passed, the tokens and dollars an
 * attempt spent, the skill's adopted variant and the best inputs on each
 * case. Each attempt opens to its own page: what it was run with, the tool
 * calls it made, how it was graded and what it said.
 *
 * @module
 */
import { createElement as h, Fragment, type JSX } from 'react'
import { parse } from '@yaks/query'
import { labelOf } from '@yaks/model'
import type { Comp } from '@yaks/graph'
import { mention, type Props, useNamed, type View } from '@yaks/inspect'
import { Markdown } from '@yaks/markdown'
import { Body, Chip, Head, Loading, Meter, Section, Table } from '@yaks/ui'
import { type Case, grid, type Group, passOf, type Row } from './grid.ts'

let { Cell, Heading, Row: Line } = Table
/** the attempts a row marks one by one before it says how many more */
let SHOWN = 12

type Io = Props['io']
type Names = Map<string, string>

let comp = (b: { [k: string]: unknown } | undefined, key: string) =>
  (b?.[key] ?? {}) as Comp
let str = (v: unknown) => v == null ? '' : String(v)

/// tokens(812) -> '812'
/// tokens(12_345) -> '12.3k'
/// tokens(6_400_000) -> '6.4M'
/** A count of tokens, short. */
export let tokens = (n: number): string =>
  n >= 1e6
    ? `${+(n / 1e6).toFixed(1)}M`
    : n >= 1e3
    ? `${+(n / 1e3).toFixed(1)}k`
    : String(Math.round(n))

/// dollars(0.5) -> '$0.50'
/// dollars(0.0042) -> '$0.0042'
/** Dollars, to the cent, or to two figures under a cent. */
export let dollars = (n: number): string =>
  n && n < 0.01 ? `$${n.toPrecision(2)}` : `$${n.toFixed(2)}`

let waiting = (got: Props['got'][string] | undefined, what: string) =>
  got?.error
    ? h(Section.Sub, { role: 'alert' }, got.error)
    : !got?.ready
    ? h(Loading, {}, `Loading ${what}…`)
    : null

let mark = (passed?: boolean) => passed == null ? '·' : passed ? '✓' : '✗'
let said = (passed?: boolean) =>
  passed == null ? 'not graded' : passed ? 'passed' : 'failed'

// A name the page asked for, linked to its page; the shared mention where
// it asked for none.
let named = (io: Io, names: Names, eid: string | undefined) =>
  !eid
    ? h('span', {}, '')
    : names.has(eid)
    ? h('a', { href: io.link(eid) }, names.get(eid))
    : mention(io, eid)

// Every attempt under a row's inputs, as a query, so the row opens to them
// in the list and a person can narrow it further.
let find = (io: Io, r: Row, kase?: string) =>
  io.find(
    [
      '.writing',
      kase ? `.writing.case=${kase}` : '',
      `.writing.variant=${r.variant}`,
      r.model ? `.writing.model=${r.model}` : '',
      r.persona ? `.writing.persona=${r.persona}` : '',
    ].filter(Boolean).join(' '),
  )

let With = ({ io, r }: { io: Io; r: Row }) =>
  h(
    Fragment,
    {},
    r.persona ? mention(io, r.persona) : null,
    r.persona && r.tools ? ' · ' : null,
    r.tools ? r.tools.join(', ') : null,
  )

// What a row's inputs are, as cells: the variant (marked adopted or best),
// the model, and the persona and tools where any row of its group has them.
type Shows = { inputs: boolean; withs: boolean }

// One row of the grid: the case (on its first row), the inputs where its
// group ran more than one set, then what its attempts scored and spent, and
// each attempt.
let Inputs = (
  { io, names, r, kase, first, group, best, shows }: {
    io: Io
    names: Names
    r: Row
    kase?: string
    first: boolean
    group: Group
    best: boolean
    shows: Shows
  },
) =>
  h(
    Line,
    {},
    h(
      Cell,
      {},
      first ? kase ? named(io, names, kase) : 'Every case' : '',
    ),
    shows.inputs
      ? h(
        Cell,
        {},
        named(io, names, r.variant),
        r.variant == group.adopted
          ? [' ', h(Chip, { key: 'a', mod: '2' }, 'adopted')]
          : null,
        best ? [' ', h(Chip, { key: 'b', mod: '1' }, 'best')] : null,
      )
      : null,
    shows.inputs ? h(Cell, {}, named(io, names, r.model)) : null,
    shows.inputs && shows.withs ? h(Cell, {}, h(With, { io, r })) : null,
    h(
      Cell,
      { mod: 'num' },
      r.graded ? `${r.passed}/${r.graded}` : '–',
    ),
    h(
      Cell,
      {},
      r.graded ? h(Meter, { value: r.passed / r.graded, width: 8 }) : '',
    ),
    h(Cell, { mod: 'num' }, r.used ? tokens(r.tokens / r.used) : '–'),
    h(Cell, { mod: 'num' }, r.dollars ? dollars(r.dollars) : '–'),
    h(
      Cell,
      {},
      ...r.runs.slice(0, SHOWN).flatMap((run, i) => [
        i ? ' ' : '',
        h('a', {
          key: run.eid,
          href: io.link(run.eid),
          title: `attempt ${i + 1}, ${said(run.passed)}`,
        }, mark(run.passed)),
      ]),
      ' ',
      h(
        'a',
        { href: find(io, r, kase) },
        r.runs.length > SHOWN ? `all ${r.runs.length}` : 'list',
      ),
    ),
  )

// What every attempt of a group ran with, where it ran with one set of
// inputs: said once above the table rather than on every row.
let Ran = ({ io, names, r }: { io: Io; names: Names; r: Row }) =>
  h(
    Fragment,
    {},
    'Every attempt ran ',
    named(io, names, r.variant),
    r.model ? [' on ', named(io, names, r.model)] : null,
    r.persona || r.tools ? [' with ', h(With, { key: 'w', io, r })] : null,
    '. ',
  )

let Grid = (
  { io, names, group }: { io: Io; names: Names; group: Group },
) => {
  let shows: Shows = {
    inputs: group.overall.length > 1,
    withs: group.overall.some((r) => r.persona || r.tools),
  }
  let row = (r: Row, i: number, c?: Case) =>
    h(Inputs, {
      key: `${c?.case ?? ''} ${i}`,
      io,
      names,
      r,
      kase: c?.case,
      first: i == 0,
      group,
      best: !!c && c.best == r,
      shows,
    })
  let heads = [
    'Case',
    ...shows.inputs ? ['Variant', 'Model'] : [],
    ...shows.inputs && shows.withs ? ['With'] : [],
  ]
  return h(
    Section,
    {},
    h(
      Section.Title,
      {},
      named(io, names, group.skill ?? group.round),
      ' ',
      h(Section.Count, {}, String(group.cases.length)),
    ),
    h(
      Section.Sub,
      {},
      group.adopted
        ? h(
          Fragment,
          {},
          'Its text now is ',
          named(io, names, group.adopted),
          '. ',
        )
        : group.skill
        ? 'No variant of it is adopted yet. '
        : '',
      shows.inputs
        ? 'Each case’s attempts by the inputs they ran with, the best first: the largest share of passes they can claim at the attempts made (the 95% lower bound), then the fewest tokens. '
        : h(Ran, { io, names, r: group.overall[0] }),
      'Tokens are the mean input and output of an attempt; dollars are what they all cost at list price.',
    ),
    h(
      Table,
      {
        cols: [...heads.map(() => null), 'num', null, 'num', 'num', null],
      },
      h(
        Table.Head,
        {},
        h(
          Line,
          {},
          ...heads.map((k) => h(Heading, { key: k }, k)),
          h(Heading, { mod: 'num' }, 'Passed'),
          h(Heading, {}, ''),
          h(Heading, { mod: 'num' }, 'Tokens'),
          h(Heading, { mod: 'num' }, 'Dollars'),
          h(Heading, {}, 'Attempts'),
        ),
      ),
      h(
        Table.Body,
        {},
        group.cases.length > 1 ? group.overall.map((r, i) => row(r, i)) : null,
        group.cases.flatMap((c) => c.rows.map((r, i) => row(r, i, c))),
      ),
    ),
  )
}

let titled = (rows: Props['got'][string] | undefined, names: Names) => {
  for (let b of rows?.rows ?? []) {
    let m = b.model as { name?: unknown; label?: unknown } | undefined
    let t = m ? labelOf(m) : str(comp(b, 'doc').title)
    if (t) names.set(b.entity.eid, t)
  }
}

/** The page: every skill's grid, and each grid of a round that develops no
 * skill, the most recently tried first. */
export let Page = ({ io, got }: Props): JSX.Element => {
  let writings = got.writings?.rows ?? []
  let groups = grid({
    writings,
    grades: got.grades?.rows,
    rounds: got.rounds?.rows,
    adopted: got.adopted?.rows,
    bests: got.bests?.rows,
  })
  let names: Names = new Map()
  for (let k of ['cases', 'variants', 'models', 'rounds']) titled(got[k], names)
  useNamed(
    io,
    groups.flatMap((g) => [g.skill, ...g.overall.map((r) => r.persona)]),
  )
  let attempts = groups.reduce(
    (n, s) => n + s.overall.reduce((m, r) => m + r.runs.length, 0),
    0,
  )
  let spent = groups.reduce(
    (n, s) => n + s.overall.reduce((m, r) => m + r.dollars, 0),
    0,
  )
  return h(
    'article',
    {},
    h(
      Head,
      {},
      h(Head.Title, {}, 'Trials'),
      h(
        Head.Sub,
        {},
        'Every attempt a trial returned, by case and what it ran with: the variant of the instructions, the model, the persona and the tools. Each mark is an attempt: ✓ passed, ✗ failed, · not graded.',
      ),
      h(
        Head.Facts,
        {},
        `${attempts.toLocaleString('en-US')} attempts · ${
          groups.reduce((n, g) => n + g.cases.length, 0)
        } cases · ${dollars(spent)}`,
      ),
    ),
    waiting(got.writings, 'the attempts') ??
      (groups.length
        ? groups.map((group) =>
          h(Grid, { key: group.skill ?? group.round, io, names, group })
        )
        : h(Section.Sub, {}, 'No trial has returned an attempt yet.')),
  )
}

type Action = { tool?: string; name?: string; args?: unknown; ok?: boolean }

// A tool call's arguments in a line.
let args = (a: unknown) =>
  a && typeof a == 'object' && Object.keys(a).length ? JSON.stringify(a) : ''

/** An attempt's page: what it ran with, how it did, the calls it made and
 * what it said. */
export let WritingPage = ({ e, io, got }: Props): JSX.Element => {
  let w = comp(e, 'writing')
  let trace = (w.trace ?? {}) as {
    actions?: Action[]
    requests?: number
    incomplete?: string
  }
  let grades = got.grades?.rows ?? []
  let passed = passOf(e, grades.map((g) => !!comp(g, 'grade').passed))
  let refs = ['case', 'variant', 'model', 'persona', 'round', 'session']
    .map((k) => str(w[k]) || undefined)
  useNamed(io, [...refs, ...grades.map((g) => str(comp(g, 'grade').model))])
  let [kase, variant, model, persona, round, session] = refs
  let u = comp(e, 'usage'), cost = comp(e, 'cost')
  let output = Object.entries((w.output ?? {}) as Comp)
    .filter(([k]) => k != 'behavior')
  let actions = trace.actions ?? []
  let by = (eid?: string) => eid ? [mention(io, eid)] : []
  let dotted = (parts: (JSX.Element | string)[]) =>
    parts.flatMap((p, i) => i ? [' · ', p] : [p])
  return h(
    'article',
    {},
    h(
      Head,
      {},
      h(Head.Title, {}, kase ? io.name(kase) : 'An attempt'),
      h(
        Head.Sub,
        {},
        ...dotted([
          ...by(variant),
          ...by(model),
          ...by(persona),
          ...w.run != null ? [`run ${w.run}`] : [],
          ...round
            ? [h(Fragment, { key: 'r' }, 'in ', mention(io, round))]
            : [],
        ]),
      ),
      h(
        Head.Facts,
        {},
        [
          trace.incomplete ? 'cut short' : said(passed),
          trace.requests != null ? `${trace.requests} requests` : '',
          typeof u.input_tokens == 'number'
            ? `${tokens(u.input_tokens)} in, ${
              tokens(Number(u.output_tokens ?? 0))
            } out`
            : '',
          cost.dollars != null ? dollars(Number(cost.dollars)) : '',
          w.ms != null ? `${(Number(w.ms) / 1000).toFixed(1)} s` : '',
          str(w.at).slice(0, 16).replace('T', ' '),
        ].filter(Boolean).join(' · '),
      ),
    ),
    h(
      Section,
      {},
      h(
        Section.Title,
        {},
        'What it did',
        ' ',
        h(Section.Count, {}, String(actions.length)),
      ),
      trace.incomplete
        ? h(Section.Sub, { role: 'alert' }, `Cut short: ${trace.incomplete}`)
        : null,
      Array.isArray(w.tools) && w.tools.length
        ? h(Section.Sub, {}, `Offered ${(w.tools as string[]).join(', ')}.`)
        : null,
      actions.length
        ? h(
          Table,
          { cols: [null, 'prose'] },
          h(
            Table.Body,
            {},
            actions.map((a, i) =>
              h(
                Line,
                { key: i },
                h(
                  Cell,
                  {},
                  `${a.tool ?? a.name ?? ''}${a.ok == false ? ' ✗' : ''}`,
                ),
                h(Cell, { mod: 'prose' }, args(a.args)),
              )
            ),
          ),
        )
        : h(Section.Sub, {}, 'It called no tool.'),
    ),
    grades.length
      ? h(
        Section,
        {},
        h(Section.Title, {}, 'Graded'),
        grades.map((g) => {
          let c = comp(g, 'grade')
          return h(
            'p',
            { key: g.entity.eid },
            c.passed ? 'Passed' : 'Failed',
            c.model ? h(Fragment, {}, ' by ', mention(io, str(c.model))) : null,
            c.said ? `: ${str(c.said)}` : '',
          )
        }),
      )
      : null,
    output.length
      ? h(
        Section,
        {},
        h(Section.Title, {}, 'What it returned'),
        h(
          Table,
          { cols: ['key', 'prose'] },
          h(
            Table.Body,
            {},
            output.map(([k, v]) =>
              h(
                Line,
                { key: k },
                h(Cell, { mod: 'key' }, k),
                h(
                  Cell,
                  { mod: 'prose' },
                  typeof v == 'string' ? v : JSON.stringify(v),
                ),
              )
            ),
          ),
        ),
      )
      : null,
    w.reply
      ? h(
        Section,
        {},
        h(Section.Title, {}, 'What it said'),
        h(Body, {}, h(Markdown, { source: str(w.reply) })),
      )
      : null,
    session ? h('p', {}, 'Its session: ', mention(io, session), '.') : null,
  )
}

let FIELDS = [
  'writing.round',
  'writing.case',
  'writing.variant',
  'writing.model',
  'writing.persona',
  'writing.tools',
  'writing.run',
  'writing.at',
  'writing.output',
  'usage',
  'cost',
].join(',')

/** The views this package draws in the browsing app. */
export let inspectViews: View[] = [
  {
    view: 'Trials.Page',
    match: true,
    asks: () => ({
      writings: `.writing .fields=${FIELDS}`,
      grades: '.grade .fields=grade.attempt,grade.passed',
      rounds: '.round .fields=round.skill,doc.title',
      adopted: '.adopted .fields=adopted.skill,adopted.at',
      bests: '.best .fields=best.case,best.at',
      cases: '.case .fields=doc.title',
      variants: '.variant .fields=doc.title',
      models: '.model .fields=model.name,model.label',
    }),
    Render: Page,
  },
  {
    view: 'Full',
    match: parse('.writing'),
    asks: (e) => ({
      grades:
        `.grade.attempt=${e.entity.eid} .fields=grade.passed,grade.said,grade.model`,
    }),
    Render: WritingPage,
  },
]
