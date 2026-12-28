/** What each request carries, piece by piece, and what carrying it cost.
 * @module */
import type { ReactNode } from 'react'
import { day } from '@yaks/ui/relative'
import { count, dollars } from '@yaks/text/money'
import { joined, type Part } from './ledger.ts'
import {
  DAY,
  DAYS,
  facts,
  indented,
  note,
  pct,
  row,
  section,
  table,
} from './ui-parts.ts'
import type { Asked } from './ui.ts'
import { tokens } from './words.ts'

// What a piece is called on the page, and the group it is listed under.
let NAMES: Record<string, string> = {
  system: 'The harness’s system prompt',
  instructions: 'Instructions',
  skills: 'Skills',
  fixed: 'Not split (its session recorded no pieces)',
  input: 'What people typed',
  output: 'What the model said',
  reasoning: 'Reasoning',
  notice: 'Notices',
  checkpoint: 'Checkpoints',
}
let groupOf = (piece: string) =>
  piece.startsWith('tool ')
    ? 'The tool list'
    : piece.startsWith('persona ')
    ? 'The persona'
    : piece.startsWith('call ')
    ? 'Tool calls'
    : piece.startsWith('result ')
    ? 'Tool results'
    : piece
let nameOf = (piece: string) =>
  NAMES[piece] ?? piece.replace(/^(tool|persona|call|result) /, '')

let merged = (all: Record<string, Part>[]) => {
  let out: Record<string, Part> = {}
  for (let parts of all) {
    for (let [k, p] of Object.entries(parts)) {
      out[k] = out[k] ? joined(out[k], p) : p
    }
  }
  return out
}
// A group's pieces as one: every request that carries the group carries
// each of them, so it was carried as often as its most carried piece.
let grouped = (all: Part[]) => ({
  ...all.reduce(joined),
  sends: Math.max(...all.map((p) => p.sends)),
})
let costOf = (p: Part) => p.cached + p.written + p.uncached
let sentOf = (p: Part) => p.read + p.write + p.fresh + p.generated

// A piece's line: tokens a request, how many carried it, its dollars read
// from the provider's cache, written to it and sent fresh, and what that
// comes to a month at this rate.
let partLine = (
  said: ReactNode,
  p: Part,
  month: number,
  mod?: string,
  name = String(said),
) =>
  row(said, [
    tokens(sentOf(p) / Math.max(1, p.sends)),
    count(p.sends),
    dollars(p.cached),
    dollars(p.written),
    dollars(p.uncached),
    dollars(costOf(p) * month),
  ], [
    name,
    sentOf(p) / Math.max(1, p.sends),
    p.sends,
    p.cached,
    p.written,
    p.uncached,
    costOf(p) * month,
  ], mod)

// The pieces, a group a line by what they cost, each group's pieces under it
// where it has more than one.
let partsTable = (
  title: string,
  parts: Record<string, Part>,
  month: number,
) => {
  let groups = new Map<string, [string, Part][]>()
  for (let [k, p] of Object.entries(parts)) {
    groups.set(groupOf(k), [...groups.get(groupOf(k)) ?? [], [k, p]])
  }
  let lines = [...groups].map(([group, all]) => ({
    group,
    all: all.sort((a, b) => costOf(b[1]) - costOf(a[1])),
    sum: grouped(all.map(([, p]) => p)),
  })).sort((a, b) => costOf(b.sum) - costOf(a.sum))
  return table(
    ['name', 'num', 'num', 'num', 'num', 'num', 'num'],
    [
      title,
      'Tokens a request',
      'Requests',
      'Cache reads',
      'Cache writes',
      'Uncached',
      'A month',
    ],
    lines.map(({ group, all, sum }) => {
      if (all.length == 1) return partLine(nameOf(all[0][0]), all[0][1], month)
      let parent = partLine(`${nameOf(group)} (${all.length})`, sum, month)
      return {
        values: parent.values,
        content: [
          parent.content,
          ...all.slice(0, 25).map(([k, p]) =>
            partLine(indented(nameOf(k)), p, month, 'quiet', nameOf(k)).content
          ),
        ],
      }
    }),
  )
}

export let carried = (asked: Asked[], now: number) => {
  let read = asked.flatMap((a) =>
    a.spending instanceof Error ? [] : [a.spending]
  )
  let prompt = merged(read.map((s) => s.prompt))
  let rest = merged(read.map((s) => s.rest))
  let split = read.map((s) => s.split).filter((s): s is string => !!s).sort()[0]
  if (!split) {
    return section(
      'What each request carries',
      note('No conversation has recorded where its tokens went yet.'),
    )
  }
  // The days the split covers, and what a month is of them.
  let days = Math.min(DAYS, Math.max(1, (now - Date.parse(split)) / DAY))
  let month = DAYS / days
  let fixed = Object.entries(prompt)
  let all = grouped(fixed.map(([, p]) => p))
  let tools = fixed.filter(([k]) => k.startsWith('tool '))
  let each = (p: Part) => sentOf(p) / Math.max(1, all.sends)
  return section(
    'What each request carries',
    facts([
      [
        'Before its conversation, a request carries',
        `${tokens(each(all))} tokens`,
      ],
      [
        'Of them, the tool list',
        tools.length
          ? `${tokens(each(grouped(tools.map(([, p]) => p))))} tokens`
          : 'none',
      ],
      [
        `That part cost, in ${count(Math.round(days))} ${
          Math.round(days) == 1 ? 'day' : 'days'
        }`,
        `${dollars(costOf(all))}, about ${
          dollars(costOf(all) * month)
        } per month`,
      ],
      ['Read from the provider’s cache', pct(all.read, sentOf(all))],
    ]),
    partsTable('The fixed part', prompt, month),
    partsTable('The rest of each request', rest, month),
    note(
      `Where each request's tokens went is kept 30 days, and recorded from ${
        day(split)
      }. The provider reports each request's totals; the fixed part is shared among its pieces by their sizes.`,
    ),
  )
}
