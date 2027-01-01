// Answers as people say them: named by each question's own words, where a
// registration keys them by question id. A conversation reads and gives a
// form's answers this way, and never handles an id.
import { Refused } from '@yaks/graph/errors'
import { type Answers, type Form, kept, ordered, type Question } from './mod.ts'

/** What a question that agrees to texts fills. */
export let CONSENT = 'sms_consent.consent'

let fold = (text: unknown) => String(text).trim().toLowerCase()

let within = (form: Form, group?: string): Question[] =>
  ordered(form.questions).filter((q) =>
    (q.question.within ?? undefined) == group
  )

// Two questions of one group can share their words; each then goes by its id.
let nameOf = (q: Question, beside: readonly Question[]): string =>
  beside.filter((b) => fold(b.question.label) == fold(q.question.label))
      .length > 1
    ? q.entity.eid
    : q.question.label

let quoted = (names: readonly string[]) => names.map((n) => `“${n}”`).join(', ')

let choice = (q: Question, value: unknown): unknown => {
  let { choices, label } = q.question
  if (!choices?.length) return value
  let found = choices.find((c) => fold(c) == fold(value))
  if (found === undefined) {
    throw new Refused(`“${label}” takes one of ${quoted(choices)}.`)
  }
  return found
}

let value = (form: Form, q: Question, said: unknown): unknown => {
  let { kind, label } = q.question
  if (said == null) return null
  if (kind == 'file') {
    throw new Refused(
      `“${label}” takes a file, which is sent on the form's page.`,
    )
  }
  if (kind == 'repeat') {
    return [said].flat().map((entry) =>
      keyed(form, entry as Answers, q.entity.eid)
    )
  }
  if (kind == 'choose') return choice(q, said)
  if (kind == 'choices') return [said].flat().map((one) => choice(q, one))
  if (kind != 'check') return said
  let yes = /^(true|yes)$/.test(fold(said))
  if (!yes && !/^(false|no)$/.test(fold(said))) {
    throw new Refused(`“${label}” takes yes or no.`)
  }
  return yes
}

/** Answers named by their questions' words (or ids), as a registration keeps
 * them. A choice is matched whatever its case; words no question of the form
 * has are refused, naming those it does. */
/// keyed({ form: {}, questions: [{ entity: { eid: 'q' }, question: { form: 'f', label: 'Your name', kind: 'line' } }] }, { 'your name': 'Ann' }) -> { q: 'Ann' }
/// keyed({ form: {}, questions: [{ entity: { eid: 'q' }, question: { form: 'f', label: 'Share', kind: 'check' } }] }, { Share: 'yes' }) -> { q: true }
export let keyed = (form: Form, said: Answers, group?: string): Answers => {
  let here = within(form, group)
  if (!said || typeof said != 'object' || Array.isArray(said)) {
    throw new Refused(
      `Give answers by question: ${quoted(here.map((q) => nameOf(q, here)))}.`,
    )
  }
  return Object.fromEntries(
    Object.entries(said).map(([name, given]) => {
      let q = here.find((q) => q.entity.eid == name) ??
        here.find((q) => fold(nameOf(q, here)) == fold(name))
      if (!q) {
        throw new Refused(
          `The form asks no “${name}”. It asks ${
            quoted(here.map((q) => nameOf(q, here)))
          }.`,
        )
      }
      return [q.entity.eid, value(form, q, given)]
    }),
  )
}

/** A registration's visible answers, named by their questions' words. */
/// worded({ form: {}, questions: [{ entity: { eid: 'q' }, question: { form: 'f', label: 'Your name', kind: 'line' } }] }, { q: 'Ann' }) -> { 'Your name': 'Ann' }
export let worded = (form: Form, answers: Answers): Answers => {
  let walk = (scope: Answers, group?: string): Answers => {
    let here = within(form, group)
    return Object.fromEntries(
      here.filter((q) => scope[q.entity.eid] != null).map((q) => {
        let held = scope[q.entity.eid]
        return [
          nameOf(q, here),
          q.question.kind == 'repeat' && Array.isArray(held)
            ? held.map((entry) => walk(entry ?? {}, q.entity.eid))
            : held,
        ]
      }),
    )
  }
  return walk(kept(form, answers))
}

/** What a form asks, for someone who will put it in their own words. */
export type Asks = {
  question: string
  kind: string
  required?: true
  choices?: readonly string[]
  hint?: string
  /** asked only when another question has this answer */
  when?: { question: string; is: unknown }
  /** seen by the app's people when its sender shares it */
  shared?: true
  /** answering it agrees to be texted, in these very words */
  agrees?: true
  /** the questions of each entry, where it repeats */
  each?: Asks[]
}

/** The questions of a form, in order, by their words. */
/// asks({ form: {}, questions: [{ entity: { eid: 'q' }, question: { form: 'f', label: 'Your name', kind: 'line', required: true } }] }) -> [{ question: 'Your name', kind: 'line', required: true }]
export let asks = (form: Form, group?: string): Asks[] => {
  let here = within(form, group)
  return here.map((q) => {
    let { kind, required, choices, hint, when, shared, fills } = q.question
    let source = when &&
      form.questions.find((s) => s.entity.eid == when.question)
    return {
      question: nameOf(q, here),
      kind,
      ...required ? { required } : {},
      ...choices?.length ? { choices } : {},
      ...hint ? { hint } : {},
      ...when && source
        ? { when: { question: source.question.label, is: when.is } }
        : {},
      ...shared ? { shared } : {},
      ...fills == CONSENT ? { agrees: true as const } : {},
      ...kind == 'repeat' ? { each: asks(form, q.entity.eid) } : {},
    }
  })
}
