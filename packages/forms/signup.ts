// The form conversation keeps its progress in the registration, in the app.
// Only the kernel brings a vouched submitter to this door.
import { type Bundle, type Comp, mint, signed } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { consentEid } from '@yaks/phone'
import { line, sub } from '@yaks/query'
import { calendarScope, type FeedHost, personalFeed } from './feed.ts'
import {
  accepted,
  type Answers,
  type Form,
  missing,
  next,
  open,
  prefilled,
  step,
  texterEid,
} from './mod.ts'

/** What a store lends the sign-up conversation held in it. */
export type SignupHost = FeedHost & {
  now: () => number
  /** the number the host proved is the person's */
  proved: (person: string) => Promise<{ phone?: string | null }>
  /** what a new registration's answers start from: the person's own row, with
   * the number proved, or nothing */
  known: (person: string) => Promise<Comp>
}

let comp = (row: Bundle | undefined, name: string): Comp =>
  row?.[name] as Comp ?? {}
let fields = (row: Comp, keys: string[]) =>
  Object.fromEntries(
    keys.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]),
  )

let definition = async (at: SignupHost, id: string) => {
  let named = await at.graph.address([id], 'form')
  let [row] = await at.graph.get([named.get(id) ?? id], [
    'form',
    'doc',
    'alias',
  ])
  if (!row?.form) throw new Refused('No such form.')
  let form: Form = {
    form: comp(row, 'form'),
    questions: await at.graph.read(
      line`.question.form=${row.entity.eid}`,
    ) as unknown as Form['questions'],
  }
  return { row, form }
}

let available = async (at: SignupHost, row: Bundle) => {
  let form = comp(row, 'form')
  let held = form.capacity == null
    ? []
    : await at.graph.read(accepted(row.entity.eid, Number(form.capacity)))
  return open({ form }, at.now(), held.length)
}

let link = async (at: SignupHost, person: string, replace = false) =>
  `calendar/${(await personalFeed(at, person, replace)).feed.token}.ics`

let progress = async (
  at: SignupHost,
  row: Bundle,
  form: Form,
  person: string,
) => ({
  registration: row.entity.eid,
  form: comp(row, 'registration').form,
  answers: comp(row, 'registration').answers ?? {},
  completed: !!row.completed,
  next: next(form, comp(row, 'registration').answers as Answers ?? {}) ?? null,
  thanks: form.form.thanks,
  calendar: await link(at, person),
})

/** One step of a sign-up, asked by a host that vouches for the person. */
export let signupIn = async (
  req: Request,
  at: SignupHost,
): Promise<Response> => {
  let args = await req.json() as {
    op: string
    person: string
    phone: string
    space?: string
    form?: string
    registration?: string
    path?: (string | number)[]
    value?: unknown
    replace?: boolean
  }
  if (!at.app || !args.person || !args.phone) {
    return Response.json({ message: 'No sign-up identity.' }, { status: 400 })
  }
  let mine = line`.registration.submitter=${args.person}`
  try {
    if (args.op == 'forms') {
      let rows = await at.graph.read('.form&?doc&?alias')
      let shown = await Promise.all(
        rows.map(async (row) =>
          await available(at, row)
            ? {
              entity: { eid: row.entity.eid },
              doc: fields(comp(row, 'doc'), ['title', 'body']),
              alias: comp(row, 'alias').name,
            }
            : null
        ),
      )
      return Response.json(shown.filter(Boolean))
    }
    if (args.op == 'mine') {
      let rows = await at.graph.read(line`${sub(mine)}&?completed&!cancelled`)
      return Response.json(
        await Promise.all(rows.map(async (row) => {
          let { form } = await definition(
            at,
            String(comp(row, 'registration').form),
          )
          return progress(at, row, form, args.person)
        })),
      )
    }
    if (args.op == 'start') {
      let { row: source, form } = await definition(at, args.form ?? '')
      let [held] = await at.graph.read(
        line`${
          sub(mine)
        }&.registration.form=${source.entity.eid}&!cancelled&!completed&.limit=1`,
      )
      if (held) {
        return Response.json(await progress(at, held, form, args.person))
      }
      if (!await available(at, source)) {
        throw new Refused('This form is closed or full.')
      }
      let answers = prefilled(form, await at.known(args.person))
      let id = mint()
      await at.graph.apply(signed([{
        entity: { eid: id },
        registration: {
          form: source.entity.eid,
          submitter: args.person,
          answers,
          at: new Date(at.now()).toISOString(),
        },
        ...missing(form, answers).length ? {} : { completed: {} },
      }], { by: at.app }))
      let [row] = await at.graph.get([id])
      return Response.json(await progress(at, row, form, args.person))
    }
    if (args.op != 'answer' && args.op != 'calendar') {
      throw new Refused('No such sign-up operation.')
    }
    if (args.op == 'calendar') {
      let [row] = await at.graph.read(
        line`${sub(await calendarScope(at, args.person))}${
          sub(
            args.registration
              ? line`&.entity.eid=${args.registration}`
              : line``,
          )
        }&.limit=1`,
      )
      if (!row) throw new Refused('No such registration.')
      return Response.json({
        calendar: await link(at, args.person, args.replace === true),
      })
    }
    let [row] = await at.graph.read(
      line`${sub(mine)}&.entity.eid=${
        args.registration ?? ''
      }&?completed&!cancelled`,
    )
    if (!row) throw new Refused('No such registration.')
    let { form } = await definition(at, String(comp(row, 'registration').form))
    let answers = comp(row, 'registration').answers as Answers ?? {}
    let took = step(form, answers, args.path, args.value)
    if (!took) return Response.json(await progress(at, row, form, args.person))
    let updated = took.answers
    let question = took.question.question
    let proof = await at.proved(args.person)
    let agreed = proof.phone == args.phone &&
      question.fills == 'sms_consent.consent' &&
      (args.value === true ||
        typeof args.value == 'string' && /^yes$/i.test(args.value.trim()))
    let [texter] = agreed
      ? await at.graph.read(line`.phone.number=${args.phone}&.limit=1`)
      : []
    let person = texter?.entity.eid ?? texterEid(args.person)
    let consent: Bundle[] = agreed
      ? [
        ...texter ? [] : [{
          entity: { eid: person },
          phone: { number: args.phone },
          form_phone: { submitter: args.person },
        }],
        {
          entity: { eid: consentEid(person) },
          sms_consent: {
            person,
            consent: [question.label, question.hint].filter(Boolean).join('\n'),
            at: new Date(at.now()).toISOString(),
            ...args.space ? { space: args.space } : {},
          },
        },
      ]
      : []
    await at.graph.apply(signed([{
      entity: row.entity,
      registration: { answers: updated },
      ...row.completed || missing(form, updated).length
        ? {}
        : { completed: {} },
    }, ...consent], { by: at.app }))
    return Response.json(
      await progress(
        at,
        {
          ...row,
          registration: {
            ...comp(row, 'registration'),
            answers: updated,
          },
          ...missing(form, updated).length ? {} : { completed: {} },
        },
        form,
        args.person,
      ),
    )
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    return Response.json({ message: error.message }, { status: 400 })
  }
}
