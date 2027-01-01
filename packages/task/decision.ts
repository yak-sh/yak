/** Questions and answers: pure values, checked at the graph's write boundary. */
import { after } from '@yaks/fp'
import type { Actor, Bundle, Comp, Hook } from '@yaks/graph'
import { link } from '@yaks/edge'
import { Refused } from '@yaks/graph/errors'
import { type Built, line } from '@yaks/query'

/** A label and a line saying what choosing it means. */
export type Choice = { label: string; description: string }
/** The ask, read whole by every door. */
export type Decision = {
  question: string
  choices: Choice[]
  recommended: string
}

/** What each choice presents, by label, in the order the decision shows them:
 * read from its `shows` edges (`edge{from, to, ord}` + `shows{choice}`). */
export type Shown = Map<string, string[]>

/** The query for a decision's `shows` edges. */
export let showing = (eid: string): Built => line`.edge.from=${eid}&.shows`

/** Each choice's shown entities, from the decision's `shows` edges. */
export let shown = (edges: Bundle[]): Shown => {
  let out: Shown = new Map()
  let sorted = [...edges].sort((a, b) =>
    Number((a.edge as Comp)?.ord ?? 0) - Number((b.edge as Comp)?.ord ?? 0)
  )
  for (let b of sorted) {
    let choice = (b.shows as Comp | undefined)?.choice
    let to = (b.edge as Comp | undefined)?.to
    if (choice == null || to == null) continue
    out.set(String(choice), [...out.get(String(choice)) ?? [], String(to)])
  }
  return out
}

/** The `shows` edges a new decision writes, one for each choice that shows
 * an entity, ordered as the choices are. */
export let shows = (
  from: string,
  choices: (Choice & { shows?: string })[],
): Bundle[] =>
  choices.flatMap((c, i) =>
    c.shows
      ? [{
        entity: { eid: `$shows-${i}` },
        edge: { from, to: c.shows, ord: i },
        shows: { choice: c.label },
      }]
      : []
  )

/** The query for the decisions waiting on `person`: assigned to them, and
 * neither answered nor cancelled. */
export let waiting = (person: string): Built =>
  line`.decision .filed.assignee=${person} !decided !cancelled`

/**
 * The decisions in `rows` as one line each: its id (`id`, the eid where it
 * gives none), its question and its choices' labels, the recommended one
 * marked.
 *
 * ```ts
 * import { asked } from '@yaks/task'
 * import { equal } from '@yaks/testing'
 *
 * let row = {
 *   entity: { eid: 'e1' },
 *   decision: {
 *     question: 'Which cover?',
 *     choices: [{ label: 'Gothic' }, { label: 'Plain' }],
 *     recommended: 'Plain',
 *   },
 * }
 * equal(asked([row], () => 'T-4'), '- T-4: Which cover? "Gothic", "Plain" (recommended)')
 * equal(asked([]), '')
 * ```
 */
export let asked = (
  rows: Bundle[],
  id: (eid: string) => string | undefined = () => undefined,
): string =>
  rows.map((b) => {
    let d = b.decision as Decision
    let labels = (d.choices ?? []).map((c) =>
      JSON.stringify(c.label) +
      (c.label == d.recommended ? ' (recommended)' : '')
    )
    return `- ${id(b.entity.eid) ?? b.entity.eid}: ${d.question} ${
      labels.join(', ')
    }`.trimEnd()
  }).join('\n')

/** The answer a door writes, optionally recording another person's words. */
export let answer = (eid: string, choice: string, by?: string): Bundle[] => [{
  entity: { eid },
  decided: { choice },
  ...(by ? { $decider: by } : {}),
}]

/**
 * An answer the system writes for whoever gave it (`actor`), once it has
 * checked the words are theirs. The first answer holds: one to a decision
 * already answered or cancelled is `Stale`. `cites` is the message the answer
 * came in, which it keeps as its source.
 *
 * ```ts
 * import { link } from '@yaks/edge'
 * import { answerAs } from '@yaks/task'
 * import { equal } from '@yaks/testing'
 *
 * let [mark, source] = answerAs('d1', 'Bus', { by: 'ada' }, 'm1')
 * equal(mark.decided, { choice: 'Bus' })
 * equal(mark.$actor, { by: 'ada' })
 * equal(source, { ...link('d1', 'cites', 'm1'), $actor: { by: 'ada' } })
 * ```
 */
export let answerAs = (
  eid: string,
  choice: string,
  actor: Actor,
  cites?: string,
): Bundle[] =>
  [
    ...answer(eid, choice).map((b) => ({
      ...b,
      $was: { decided: { '': null }, cancelled: { '': null } },
    })),
    ...(cites ? [link(eid, 'cites', cites)] : []),
  ].map((b) => ({ ...b, $actor: actor }))

/** A stale answer attempt can read the decision's settled state. */
export let DECISION_SETTLED = 'This decision is already answered or cancelled'

/** Refuses a decision that contradicts itself, whoever writes it. One with no
 * choices asks for the person's own words, and one with no recommendation (an
 * approval, say) leaves the pick to them. */
let consistent = (b: Bundle): void => {
  let d = b.decision as Partial<Decision>
  if (b.task == null) throw new Refused('A decision must be a task')
  if (!d.question?.trim()) throw new Refused('A decision needs a question')
  let labels = (d.choices ?? []).map((c) => c.label?.trim())
  if (labels.some((l) => !l) || new Set(labels).size != labels.length) {
    throw new Refused('Choice labels must be nonempty and distinct')
  }
  if (
    d.recommended != null && !d.choices?.some((c) => c.label == d.recommended)
  ) {
    let named = (d.choices ?? []).map((c) => JSON.stringify(c.label)).join(', ')
    throw new Refused(`Recommend one of the choices by its label: ${named}`, {
      comp: 'decision',
      prop: 'recommended',
    })
  }
}

// An answer says something.
let answering = (b: Bundle): void => {
  if (b.decided && !(b.decided as Comp).choice?.toString().trim()) {
    throw new Refused('Answer a decision with a choice')
  }
}

/**
 * A question's title and body, as any task has: the sentence that asks, and
 * what was said around it. A question nobody put as one is titled by its first
 * sentence.
 *
 * ```ts
 * import { titled } from '@yaks/task'
 * import { assertEquals } from '@std/assert'
 * assertEquals(titled('Which cover?'), { title: 'Which cover?' })
 * assertEquals(
 *   titled('The printer needs one by Friday. Which cover? Red costs more.'),
 *   {
 *     title: 'Which cover?',
 *     body: 'The printer needs one by Friday.\n\nRed costs more.',
 *   },
 * )
 * ```
 */
export let titled = (question: string): { title: string; body?: string } => {
  let text = question.trim()
  let said = text.split(/(?<=[.?!])\s+|\n+/)
  let title = (said.find((s) => s.endsWith('?')) ?? said[0]).trim()
  let at = text.indexOf(title)
  let body = [text.slice(0, at), text.slice(at + title.length)]
    .map((s) => s.trim()).filter(Boolean).join('\n\n')
  return { title, ...(body ? { body } : {}) }
}

/** Refuses an ask that is not whole, as decision_new and decision_record make
 * one: two to four described choices, one of them recommended. */
export let check = (b: Bundle): void => {
  let d = b.decision as Decision
  consistent(b)
  if (
    !Array.isArray(d.choices) || d.choices.length < 2 || d.choices.length > 4
  ) {
    throw new Refused('Offer two to four choices')
  }
  if (d.choices.some((c) => !c.description?.trim())) {
    throw new Refused('Each choice needs a description')
  }
  if (d.recommended == null) throw new Refused('Recommend one of the choices')
  answering(b)
}

/** Validate the merged decision, including partial edits and direct graph writes. */
export let deciding: Hook = (bundles, tx) => {
  let touched = bundles.filter((b) =>
    'decision' in b || 'decided' in b || 'task' in b
  )
  if (!touched.length) return bundles
  return after(tx.get(touched.map((b) => b.entity.eid)), (rows) => {
    let held = new Map(rows.map((b) => [b.entity.eid, b]))
    let normalized = new Map<Bundle, Bundle>()
    for (let b of touched) {
      let old = held.get(b.entity.eid)
      let next = { ...old, ...b }
      if (b.decision && old?.decision) {
        next.decision = { ...old.decision as Comp, ...b.decision as Comp }
      }
      if (!next.decision) {
        if ((b.decided as Comp)?.choice != null) {
          throw new Refused('Only a decision can be answered with a choice')
        }
        continue
      }
      if (b.decided != null && (old?.decided || next.cancelled)) {
        throw new Refused(DECISION_SETTLED, {
          eid: b.entity.eid,
          comp: 'decided',
          prop: 'choice',
        })
      }
      // An answer is not refused for how its question was once stored.
      if (b.decision || 'task' in b) consistent(next)
      answering(next)
      let choice = (b.decided as Comp | undefined)?.choice
      if (typeof choice == 'string' && choice != choice.trim()) {
        next.decided = { ...b.decided as Comp, choice: choice.trim() }
        normalized.set(b, { ...b, decided: next.decided })
      }
      held.set(b.entity.eid, next)
    }
    return bundles.map((b) => normalized.get(b) ?? b)
  })
}
