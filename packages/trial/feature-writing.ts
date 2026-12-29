/** Graph records for feature recall: one writing per attempt, with reusable
 * cases and variants. */
import { type Bundle, type Graph, mint } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import {
  type Offer,
  type Presentation,
  type Sat,
  variantOf,
} from './feature-run.ts'
import { type Ask, due, missTask } from './feature.ts'

export let recallRound = (door: string): string =>
  derivedEid(`feature-recall:round:${door}`)

let caseOf = (door: string, say: string) =>
  derivedEid(`feature-recall:case:${JSON.stringify([door, say])}`)

// An offer as its variant: what the agent was shown, and, of an edited one,
// the offer it came from and the edits.
let offered = (shown: string, opening: Offer | Presentation): Bundle => {
  let { shown: _, edited, ...offer } = opening as Offer
  let parts = edited?.variant.edits.map((e) =>
    `${e.with == null ? 'without' : 'with new'} ${e.part}`
  )
  return {
    entity: { eid: variantOf(shown) },
    variant: { ...edited?.variant ?? { body: JSON.stringify(offer) } },
    doc: { title: [`Offer ${shown}`, ...parts ?? []].join(', ') },
  }
}

/** Keep the offer and its result together, including on a partial command run. */
export let keepWriting = async (
  g: Pick<Graph, 'apply'>,
  s: Sat,
  opening: Offer | Presentation,
  o: {
    door: string
    model: string
    modelName?: string
    run: number
    hash: string
    at: string
  },
): Promise<string> => {
  let eid = mint()
  let round = recallRound(o.door)
  let kase = caseOf(o.door, s.say)
  let variant = variantOf(s.shown)
  let { edited } = opening as Offer
  await g.apply([
    ...(o.modelName
      ? [{
        entity: { eid: o.model },
        model: { name: o.modelName },
      }]
      : []),
    {
      entity: { eid: round },
      round: {},
      doc: { title: `Feature recall: ${o.door}` },
    },
    {
      entity: { eid: kase },
      case: { body: s.say, behavior: { door: o.door, needs: s.needs } },
      doc: { title: s.say },
    },
    ...edited ? [offered(edited.whole.shown, edited.whole)] : [],
    offered(s.shown, opening),
    {
      entity: { eid },
      writing: {
        round,
        case: kase,
        variant,
        model: o.model,
        run: o.run,
        trace: {
          hash: o.hash,
          actions: s.actions,
          pages: s.pagesRead,
          requests: s.requests,
          ...s.incomplete ? { incomplete: s.incomplete } : {},
        },
        // A sitting cut off is neither a pass nor a miss.
        output: {
          ...s.incomplete
            ? {}
            : { behavior: s.missed.length ? 'fail' : 'pass' },
          missed: s.missed,
        },
        reply: s.reply,
        at: o.at,
      },
      ...Object.keys(s.usage).length ? { usage: s.usage } : {},
    },
  ])
  return eid
}

type Last = { hash: string; at: string; pages: string[]; cuts: number }

let lastOf = (kept: Bundle[], byCase: Map<string, string>) => {
  let last: Record<string, Last> = Object.create(null)
  let sat = kept.map((b) =>
    b.writing as {
      case: string
      at: string
      trace?: Pick<Last, 'hash' | 'pages'> & { incomplete?: string }
    }
  ).sort((a, b) => a.at.localeCompare(b.at))
  for (let { case: kase, at, trace } of sat) {
    let say = byCase.get(kase)
    if (say == null || !trace?.hash) continue
    let cuts = trace.incomplete ? (last[say]?.cuts ?? 0) + 1 : 0
    last[say] = { at, hash: trace.hash, pages: trace.pages, cuts }
  }
  return last
}

/** Select changed requests and the least recently run unchanged requests. */
export let dueAsks = async (
  g: Pick<Graph, 'read'>,
  door: string,
  model: string,
  asks: Ask[],
  hashOf: (ask: Ask, pages: readonly string[]) => Promise<string>,
  rest: number,
): Promise<Ask[]> => {
  let kept = await g.read(
    line`.writing.round=${
      recallRound(door)
    } .writing.model=${model} .fields=writing.case,writing.at,writing.trace`,
  )
  let last = lastOf(
    kept,
    new Map(asks.map((a) => [caseOf(door, a.say), a.say])),
  )
  let hashes = Object.fromEntries(
    await Promise.all(
      asks.map(async (a) => [a.say, await hashOf(a, last[a.say]?.pages ?? [])]),
    ),
  )
  return due(asks, last, hashes, rest)
}

/** File one task per missed feature and door where none is open. A sitting cut
 * off says nothing of the features it had yet to reach, and files none. */
export let fileMisses = async (
  g: Pick<Graph, 'read' | 'apply'>,
  s: Pick<Sat, 'say' | 'missed' | 'incomplete'>,
  o: { door: string; model: string; sitting: string; project: string },
): Promise<string[]> => {
  if (s.incomplete) return []
  let filed: string[] = []
  for (let feature of s.missed) {
    let [open] = await g.read(
      line`.recall_miss.feature=${feature} .recall_miss.door=${o.door} !completed !cancelled .limit=1 .fields=entity.eid`,
    )
    if (open) continue
    await g.apply([{
      entity: { eid: mint() },
      ...missTask({ ...o, feature, say: s.say }),
    }])
    filed.push(feature)
  }
  return filed
}
