/**
 * The Adopted page, as the browsing app draws it in a browser and a
 * terminal: every adoption (./adopt.ts), newest first, a line each saying
 * what changed, the verdict that decided it, who and when, with a button that
 * reverts it. Each opens to its own page: the diff of the instructions, or
 * the model or result before and after, then the round that decided it and
 * each of its attempts on either side.
 *
 * @module
 */
import { createElement as h, Fragment, type JSX } from 'react'
import { parse } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { mention, type Props, type View } from '@yaks/inspect'
import { toolEid } from '@yaks/tools/result'
import { Button, Chip, Diff, Head, Loading, Section, Table } from '@yaks/ui'
import { verdictLine } from './adoption.ts'
import { passOf } from './grid.ts'

let { Cell, Heading, Row: Line } = Table

type Io = Props['io']

let comp = (b: Bundle | undefined, key: string) => (b?.[key] ?? {}) as Comp
let str = (v: unknown) => v == null ? '' : String(v)
let at = (b: Bundle) => str(comp(b, 'adoption').at)

let waiting = (got: Props['got'][string] | undefined, what: string) =>
  got?.error
    ? h(Section.Sub, { role: 'alert' }, got.error)
    : !got?.ready
    ? h(Loading, {}, `Loading ${what}…`)
    : null

let mark = (passed?: boolean) => passed == null ? '·' : passed ? '✓' : '✗'

/** Reverts an adoption through `trial_revert`, which writes the revert's
 * own row as whoever pressed. */
export let revert = (
  io: Pick<Io, 'apply'>,
  eid: string,
): void | Promise<void> =>
  io.apply([{
    entity: { eid: '$revert' },
    call: { to: toolEid('trial_revert'), args: { adoption: eid } },
  }])

let Revert = ({ io, eid }: { io: Io; eid: string }) =>
  io.edits
    ? h(Button, { type: 'button', onClick: () => revert(io, eid) }, 'Revert')
    : null

// Whether a row can still be reverted: neither reverted nor a revert.
let standing = (b: Bundle, undone: Set<string>) =>
  !undone.has(b.entity.eid) && !comp(b, 'adoption').reverts

/** The page: every adoption, newest first, a line each. */
export let Page = ({ io, got }: Props): JSX.Element => {
  let rows = [...got.adoptions?.rows ?? []].sort((a, b) =>
    at(b).localeCompare(at(a))
  )
  let undone = new Set(rows.map((b) => str(comp(b, 'adoption').reverts)))
  return h(
    'article',
    {},
    h(
      Head,
      {},
      h(Head.Title, {}, 'Adopted'),
      h(
        Head.Sub,
        {},
        'Every change a trial decided: a skill’s instructions, a persona, a model or a case’s best result, with the verdict that decided it. Each opens to its diff and the attempts behind it.',
      ),
      h(Head.Facts, {}, `${rows.length} adopted`),
    ),
    waiting(got.adoptions, 'the adoptions') ??
      (rows.length
        ? h(
          Table,
          { cols: [null, null, 'prose', null, null] },
          h(
            Table.Head,
            {},
            h(
              Line,
              {},
              ...['When', 'What changed', 'Verdict', 'By', ''].map((k) =>
                h(Heading, { key: k }, k)
              ),
            ),
          ),
          h(
            Table.Body,
            {},
            rows.map((b) => {
              let a = comp(b, 'adoption')
              let { by } = comp(b, 'adoption')
              return h(
                Line,
                { key: b.entity.eid },
                h(Cell, {}, at(b) ? io.when(at(b)) : ''),
                h(
                  Cell,
                  {},
                  h(
                    'a',
                    { href: io.link(b.entity.eid) },
                    str(comp(b, 'doc').title) || 'An adoption',
                  ),
                  ' ',
                  h(Chip, {}, str(a.what)),
                  undone.has(b.entity.eid)
                    ? [' ', h(Chip, { key: 'r', mod: '2' }, 'reverted')]
                    : null,
                ),
                h(
                  Cell,
                  { mod: 'prose' },
                  verdictLine(a.verdict as Comp | undefined),
                ),
                h(Cell, {}, by ? mention(io, str(by)) : ''),
                h(
                  Cell,
                  {},
                  standing(b, undone)
                    ? h(Revert, { io, eid: b.entity.eid })
                    : null,
                ),
              )
            }),
          ),
        )
        : h(Section.Sub, {}, 'Nothing has been adopted yet.')),
  )
}

// One side's attempts in the round: its model, how many passed, and a mark
// for each that opens its page.
let Side = (
  { io, side, runs, grades }: {
    io: Io
    side: string
    runs: Bundle[]
    grades: Map<string, boolean[]>
  },
) => {
  let mine = runs.filter((w) => comp(w, 'writing').variant == side)
  let passes = mine.map((w) => passOf(w, grades.get(w.entity.eid) ?? []))
  let graded = passes.filter((p) => p != null)
  let models = [
    ...new Set(mine.map((w) => str(comp(w, 'writing').model)).filter(Boolean)),
  ]
  return h(
    Line,
    {},
    h(Cell, {}, mention(io, side)),
    h(
      Cell,
      {},
      ...models.map((m) => h(Fragment, { key: m }, mention(io, m))),
    ),
    h(
      Cell,
      { mod: 'num' },
      graded.length ? `${graded.filter(Boolean).length}/${graded.length}` : '–',
    ),
    h(
      Cell,
      {},
      ...mine.flatMap((w, i) => [
        i ? ' ' : '',
        h(
          'a',
          { key: w.entity.eid, href: io.link(w.entity.eid) },
          mark(passes[i]),
        ),
      ]),
    ),
  )
}

// The models a side's attempts asked, in a line.
let modelsOf = (io: Io, runs: Bundle[], side: string) => {
  let seen = [
    ...new Set(
      runs.filter((w) => comp(w, 'writing').variant == side)
        .map((w) => str(comp(w, 'writing').model)).filter(Boolean),
    ),
  ]
  return seen.length
    ? seen.map((m) => h(Fragment, { key: m }, mention(io, m)))
    : ['its round’s']
}

/** An adoption's page: what changed, as a diff or before and after, and the
 * round and attempts that decided it. */
export let AdoptionPage = ({ e, io, got }: Props): JSX.Element => {
  let a = comp(e, 'adoption')
  let [from, to, round] = [a.from, a.to, a.round].map(str)
  let runs = got.runs?.rows ?? []
  let grades = new Map<string, boolean[]>()
  for (let g of got.grades?.rows ?? []) {
    let c = comp(g, 'grade'), of = str(c.attempt)
    grades.set(of, [...grades.get(of) ?? [], !!c.passed])
  }
  let undoneBy = got.reverted?.rows?.[0]
  let { by } = comp(e, 'adoption')
  let model = a.what == 'model'
  return h(
    'article',
    {},
    h(
      Head,
      {},
      h(Head.Title, {}, str(comp(e, 'doc').title) || 'An adoption'),
      h(
        Head.Sub,
        {},
        h(Chip, {}, str(a.what)),
        by ? [' by ', mention(io, str(by))] : null,
        at(e) ? ` ${io.when(at(e))}` : '',
        round ? [' · in ', mention(io, round)] : null,
        a.reverts ? [' · it reverts ', mention(io, str(a.reverts))] : null,
        undoneBy ? [' · reverted by ', mention(io, undoneBy.entity.eid)] : null,
      ),
      h(Head.Facts, {}, verdictLine(a.verdict as Comp | undefined)),
    ),
    !undoneBy && !a.reverts ? h(Revert, { io, eid: e.entity.eid }) : null,
    h(
      Section,
      {},
      h(Section.Title, {}, 'What changed'),
      a.what == 'best'
        ? h(
          Section.Sub,
          {},
          'The best was ',
          from ? mention(io, from) : 'none',
          ' and is now ',
          mention(io, to),
          '.',
        )
        : h(
          Fragment,
          {},
          model
            ? h(
              Section.Sub,
              {},
              'The model was ',
              ...modelsOf(io, runs, from),
              ' and is now ',
              ...modelsOf(io, runs, to),
              '.',
            )
            : null,
          a.before == a.after
            ? h(Section.Sub, {}, 'The instructions are the same.')
            : h(Diff, { before: str(a.before), after: str(a.after) }),
        ),
    ),
    round
      ? h(
        Section,
        {},
        h(Section.Title, {}, 'What decided it'),
        h(
          Section.Sub,
          {},
          'The attempts of ',
          mention(io, round),
          ' on either side: each mark opens one, ✓ passed, ✗ failed, · not graded.',
        ),
        waiting(got.runs, 'the attempts') ?? h(
          Table,
          { cols: [null, null, 'num', null] },
          h(
            Table.Head,
            {},
            h(
              Line,
              {},
              ...['Variant', 'Model', 'Passed', 'Attempts'].map((k) =>
                h(Heading, { key: k }, k)
              ),
            ),
          ),
          h(
            Table.Body,
            {},
            [to, from].filter(Boolean).map((side) =>
              h(Side, { key: side, io, side, runs, grades })
            ),
          ),
        ),
      )
      : null,
  )
}

let FIELDS =
  'writing.variant,writing.case,writing.run,writing.model,writing.output'

/** The views this page draws in the browsing app. */
export let inspectViews: View[] = [
  {
    view: 'Adopted.Page',
    match: true,
    asks: () => ({
      adoptions:
        '.adoption .fields=adoption.what,adoption.verdict,adoption.reverts,adoption.at,adoption.by,doc.title',
    }),
    Render: Page,
  },
  {
    view: 'Full',
    match: parse('.adoption'),
    asks: (e) => {
      let a = comp(e, 'adoption'), round = str(a.round)
      return {
        reverted: `.adoption.reverts=${e.entity.eid} .fields=doc.title`,
        ...round && a.what != 'best'
          ? {
            runs: `.writing .writing.round=${round} .fields=${FIELDS}`,
            grades:
              `.grade .grade.attempt.writing.round=${round} .fields=grade.attempt,grade.passed`,
          }
          : {},
      }
    },
    Render: AdoptionPage,
  },
]
