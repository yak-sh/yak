import { workingAt } from './operator-working.ts'
import { same } from '@yaks/fp'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

type AppDecision = { app: string; row: string }

/** A question from the app store for its person's Updates: `to` asked, or,
 * when `to` is no person here (the Operator, as its space, wrote the step's
 * builder), the person whose Operator session `via` wrote it. */
export type AppAsking = AppDecision & {
  to: string
  via?: string
  title: string
  decision: Comp
}

/** The answer held on the app's decision. */
export type AppAnswer = AppDecision & { decided: Comp }

let eidOf = ({ app, row }: AppDecision) =>
  derivedEid(`app-decision|${app}|${row}`)

// The app's store keeps whatever its app wrote, so its question is made
// consistent here: a choice with no label or a repeated one is left out, and
// so is a recommendation that names none of them.
let asks = ({ title, decision }: AppAsking): Comp => {
  let labels = new Set<string>()
  let choices = ((decision.choices ?? []) as Comp[]).filter((c) => {
    let label = String(c.label ?? '').trim()
    return label && !labels.has(label) && labels.add(label)
  })
  return {
    ...decision,
    question: String(decision.question ?? '').trim() || title.trim() ||
      'Your app asks',
    choices,
    recommended: choices.some((c) => c.label == decision.recommended)
      ? decision.recommended
      : null,
  }
}

/** The same question has the same identity every time the app asks. */
export let appDecision = (asking: AppAsking): Bundle => ({
  entity: { eid: eidOf(asking) },
  task: {},
  doc: { title: asking.title },
  decision: asks(asking),
  filed: { assignee: asking.to },
  app_decision: { app: asking.app, row: asking.row },
})

/** Keep the question in the Operator store `g`, asked of its person: a
 * workflow the Operator set up asks the person it set it up for. */
export let askAppDecision = async (
  g: Pick<Graph, 'get' | 'apply'>,
  asking: AppAsking,
): Promise<void> => {
  let [to] = await g.get([asking.to], ['person'])
  let person = !to?.person && asking.via
    ? (await workingAt(g, asking.via))?.person
    : undefined
  await g.apply([
    appDecision({ ...asking, to: person ?? asking.to }),
  ], { trusted: true })
}

/** Close an existing question with the app's answer and its provenance. The
 * app's own answer stands, so one recorded here before it, or a cancellation,
 * is taken back in the same write. One that says nothing cancels the question,
 * which no longer waits. */
export let keepAppAnswer = async (
  g: Pick<Graph, 'get' | 'apply'>,
  answer: AppAnswer,
) => {
  let eid = eidOf(answer)
  let [row] = await g.get([eid], ['app_decision', 'decided', 'cancelled'])
  if (!row?.app_decision) return
  let choice = [answer.decided.choice, answer.decided.verdict]
    .map((s) => String(s ?? '').trim()).find(Boolean)
  let decided = { ...answer.decided, choice }
  if (choice ? same(row.decided, decided) : row.cancelled) return
  await g.apply([
    ...(row.decided || row.cancelled
      ? [{ entity: { eid }, decided: null, cancelled: null }]
      : []),
    choice
      ? { entity: { eid }, decided }
      : { entity: { eid }, cancelled: { reason: 'Settled in the app.' } },
  ], { trusted: true })
}
