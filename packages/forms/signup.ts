// A person's own entries on an app's forms, read and written for them by
// someone they are talking with. An entry is the registration the form's web
// door files, held to the same rules (./rules.ts). Only the kernel brings a
// vouched submitter to this door.
import { same } from '@yaks/fp'
import { type Bundle, type Comp, mint, signed } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { consentEid, consentRemoved } from '@yaks/phone'
import { line, sub } from '@yaks/query'
import { calendarScope, type FeedHost, personalFeed } from './feed.ts'
import {
  accepted,
  type Answers,
  type Form,
  kept,
  missing,
  open,
  prefilled,
  texterEid,
} from './mod.ts'
import { asks, CONSENT, keyed, worded } from './worded.ts'

/** What a store lends the entries kept in it. */
export type SignupHost = FeedHost & {
  now: () => number
  /** the number the host proved is the person's */
  proved: (person: string) => Promise<{ phone?: string | null }>
  /** what a new entry's answers start from: the person's own row, with the
   * number proved, or nothing */
  known: (person: string) => Promise<Comp>
}

/** What the door is asked, by a host that vouches for `person`. */
type Ask = {
  op: string
  person: string
  phone: string
  space?: string
  form?: string
  entry?: string
  answers?: Answers
  withdraw?: boolean
  replace?: boolean
}

/** How many of a person's own entries are told, newest first. */
let MOST = 10

let comp = (row: Bundle | undefined, name: string): Comp =>
  row?.[name] as Comp ?? {}
// A waitlisted entry was sent: it waits on the app's people, not its sender.
let sent = (row?: Bundle) => !!(row?.completed || row?.waitlisted)
let answersOf = (row?: Bundle) =>
  comp(row, 'registration').answers as Answers ?? {}

let formOf = async (at: SignupHost, row: Bundle): Promise<Form> => ({
  form: comp(row, 'form'),
  questions: await at.graph.read(
    line`.question.form=${row.entity.eid}`,
  ) as unknown as Form['questions'],
})

let definition = async (at: SignupHost, id: string) => {
  let named = await at.graph.address([id], 'form')
  let [row] = await at.graph.get([named.get(id) ?? id], [
    'form',
    'doc',
    'alias',
    'event',
  ])
  if (!row?.form) throw new Refused('No such form.')
  return { row, form: await formOf(at, row) }
}
type Defined = Awaited<ReturnType<typeof definition>>

let available = async (at: SignupHost, row: Bundle) => {
  let form = comp(row, 'form')
  let held = form.capacity == null
    ? []
    : await at.graph.read(accepted(row.entity.eid, Number(form.capacity)))
  return open({ form }, at.now(), held.length)
}

let mine = (person: string) =>
  line`.registration.submitter=${person}&?completed&?waitlisted&!cancelled`

let link = async (at: SignupHost, person: string, replace = false) =>
  `calendar/${(await personalFeed(at, person, replace)).feed.token}.ics`

// A form as someone who knows the place would know it, with what the person's
// own row already answers.
let told = async (at: SignupHost, row: Bundle, known: Comp) => {
  let form = await formOf(at, row),
    { shares, closes, thanks, notify } = form.form
  let sharing = shares &&
    form.questions.find((q) => q.entity.eid == shares.question)
  let answers = worded(form, prefilled(form, known))
  return {
    form: comp(row, 'alias').name ?? row.entity.eid,
    title: comp(row, 'doc').title,
    about: comp(row, 'doc').body,
    closes,
    thanks,
    ...notify?.length ? { emails: notify.length } : {},
    questions: asks(form),
    ...sharing
      ? { shared_when: { question: sharing.question.label, is: shares!.is } }
      : {},
    ...Object.keys(answers).length ? { known: answers } : {},
  }
}

let entryOf = async (
  at: SignupHost,
  row: Bundle,
  { row: source, form }: Defined,
  person: string,
) => {
  let owed = missing(form, answersOf(row)).map((o) => o.question.question.label)
  return {
    entry: row.entity.eid,
    form: comp(source, 'doc').title ?? comp(source, 'alias').name,
    at: comp(row, 'registration').at,
    state: row.waitlisted ? 'waitlisted' : row.completed ? 'sent' : 'not sent',
    answers: worded(form, answersOf(row)),
    ...owed.length ? { missing: owed } : {},
    ...source.event ? { calendar: await link(at, person) } : {},
  }
}

let read = async (at: SignupHost, { person }: Ask) => {
  let [forms, entries, known] = await Promise.all([
    at.graph.read('.form&?doc&?alias'),
    at.graph.read(
      line`${sub(mine(person))}&.order=-registration.at&.limit=${MOST}`,
    ),
    at.known(person),
  ])
  let [shown, theirs] = await Promise.all([
    Promise.all(
      forms.map(async (row) =>
        await available(at, row) ? [await told(at, row, known)] : []
      ),
    ),
    Promise.all(entries.map(async (row) =>
      entryOf(
        at,
        row,
        await definition(at, String(comp(row, 'registration').form)),
        person,
      )
    )),
  ])
  return { forms: shown.flat(), entries: theirs }
}

let agreed = (value: unknown) =>
  value === true || typeof value == 'string' && /^\W*yes\W*$/i.test(value)

// What the person said of being texted, beside the answer it is: a yes agrees
// in the form's own words, at the number proved theirs, and a yes taken back
// takes the agreement with it.
let consenting = async (
  at: SignupHost,
  form: Form,
  said: Answers,
  before: Answers,
  args: Ask,
): Promise<Bundle[]> => {
  let q = form.questions.find((q) =>
    q.question.fills == CONSENT && !q.question.within &&
    said[q.entity.eid] != null
  )
  if (!q) return []
  let yes = agreed(said[q.entity.eid])
  if (!yes && !agreed(before[q.entity.eid])) return []
  if ((await at.proved(args.person)).phone != args.phone) return []
  let [texter] = await at.graph.read(
    line`.phone.number=${args.phone}&.limit=1`,
  )
  let person = texter?.entity.eid ?? texterEid(args.person)
  if (!yes) return consentRemoved(person)
  return [
    ...texter ? [] : [{
      entity: { eid: person },
      phone: { number: args.phone },
      form_phone: { submitter: args.person },
    }],
    {
      entity: { eid: consentEid(person) },
      sms_consent: {
        person,
        consent: [q.question.label, q.question.hint].filter(Boolean)
          .join('\n'),
        at: new Date(at.now()).toISOString(),
        ...args.space ? { space: args.space } : {},
      },
    },
  ]
}

let write = async (at: SignupHost, args: Ask) => {
  let own = mine(args.person)
  let [held] = args.entry
    ? await at.graph.read(line`${sub(own)}&.entity.eid=${args.entry}`)
    : []
  if (args.entry && !held) throw new Refused('No such entry of theirs.')
  let defined = await definition(
    at,
    held ? String(comp(held, 'registration').form) : args.form ?? '',
  )
  let { row: source, form } = defined
  let save = (rows: Bundle[]) => at.graph.apply(signed(rows, { by: at.app! }))
  if (args.withdraw) {
    if (!held) throw new Refused('Name the entry to withdraw.')
    await save([{ entity: held.entity, cancelled: {} }])
    return { entry: held.entity.eid, state: 'withdrawn' }
  }
  let said = keyed(form, args.answers ?? {})
  let fresh: Answers = {}
  if (!held) {
    let before = await at.graph.read(
      line`${sub(own)}&.registration.form=${source.entity.eid}`,
    )
    fresh = prefilled(form, await at.known(args.person))
    let whole = kept(form, { ...fresh, ...said })
    // The same words sent again, as by a call that was retried, are one entry.
    let again = before.find((b) =>
      sent(b) && same(kept(form, answersOf(b)), whole)
    )
    if (again) return entryOf(at, again, defined, args.person)
    held = before.find((b) => !sent(b))!
    if (!held && !await available(at, source)) {
      throw new Refused('This form is closed or full.')
    }
  }
  let earlier = answersOf(held)
  let answers = kept(form, { ...held ? earlier : fresh, ...said })
  let owed = missing(form, answers)
  if (sent(held) && owed.length) {
    throw new Refused(
      `A sent entry keeps its required answers: “${
        owed[0].question.question.label
      }”.`,
    )
  }
  let eid = held?.entity.eid ?? mint()
  await save([
    {
      entity: { eid },
      registration: {
        ...held ? {} : {
          form: source.entity.eid,
          submitter: args.person,
          at: new Date(at.now()).toISOString(),
        },
        answers,
      },
      ...sent(held) || owed.length ? {} : { completed: {} },
    },
    ...await consenting(at, form, said, earlier, args),
  ])
  let [row] = await at.graph.get([eid])
  return {
    ...await entryOf(at, row, defined, args.person),
    thanks: form.form.thanks,
  }
}

let calendar = async (at: SignupHost, args: Ask) => {
  let [row] = await at.graph.read(
    line`${sub(await calendarScope(at, args.person))}&.limit=1`,
  )
  if (!row) throw new Refused('They have no entry here.')
  return { calendar: await link(at, args.person, args.replace === true) }
}

/** Read the open forms with the person's own entries, `write` one of those,
 * or give their `calendar`, asked by a host that vouches for the person. */
export let signupIn = async (
  req: Request,
  at: SignupHost,
): Promise<Response> => {
  let args = await req.json() as Ask
  if (!at.app || !args.person || !args.phone) {
    return Response.json({ message: 'No sign-up identity.' }, { status: 400 })
  }
  let run = { read, write, calendar }[args.op]
  try {
    if (!run) throw new Refused('No such form operation.')
    return Response.json(await run(at, args))
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    return Response.json({ message: error.message }, { status: 400 })
  }
}
