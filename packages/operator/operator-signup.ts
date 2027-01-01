// A space's forms as its Operator knows them while it talks with someone:
// what they take, what this person sent, and the tool that writes an entry.
// Each entry is @yaks/forms/signup's, asked at the app's store. Also where a
// text to a space's own number goes.
import { costOf } from '@yaks/billing/text-spend'
import type { Door } from '@yaks/durable-object/door'
import { formKeyword } from '@yaks/forms/text'
import type { Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { apart } from '@yaks/identity/admission'
import { writes } from '@yaks/member'
import {
  type Arrival,
  Blocked,
  type Keyword,
  replies,
  shown,
} from '@yaks/phone'
import { textStopped } from '@yaks/phone/opt-out'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Happened, Role, Space } from '@yaks/platform/directory-types'
import { appUrl, type Host } from '@yaks/platform/host'
import { storeName } from '@yaks/platform/names'
import type { Tool } from '@yaks/session'
import { KERNEL } from '@yaks/store/meta'
import { type Starter, wake } from '@yaks/store/starting'
import { part } from '@yaks/effects/progress'
import { refuse } from '@yaks/tools/arguments'
import { background, caught } from '@yaks/workerd/defects'
import { lastAsked, lastTexted } from './operator-arrival.ts'
import { reachOf } from './operator-beyond.ts'
import type { LineCtx, OperatorLines } from './operator-line.ts'
import type { KernelAsk } from './operator-seat.ts'
import { confirmOf } from './operator-trust.ts'

type Came = Arrival & { via: string }

/** What a host lends signing up by text and the texts to a space's number. */
export type SignupHost = {
  /** the address its apps are at */
  env: Host
  /** where its stores are started ahead of a call */
  starter: Starter
  directory: Directory
  store: (space: Space, app: App) => Door
  /** the word to a space's Operator */
  ask: (space: string) => KernelAsk
  /** who texts from a number, signed up where nobody is known by it */
  phonedIn: (number: string) => Promise<string>
  textedOperator: (
    space: Space,
    person: string,
    arrival: Came,
    options?: { guest?: boolean },
  ) => Promise<unknown>
  /** what a space's number answers a carrier keyword with */
  repliesOf: (number: string) => Promise<Parameters<typeof replies>[1]>
  answerText: (
    space: Space,
    request: Parameters<OperatorLines<never, LineCtx>['answerText']>[2],
    text: string,
  ) => Promise<unknown>
  /** tell a space's Operator what happened there */
  tell: (space: Space, happened: Happened) => Promise<unknown>
  /** count a text's cost on the space's month */
  counted: (space: Space, cost: number) => Promise<unknown>
}

/**
 * Of `numbers`, those the space's number `line` may not text unasked: whoever
 * has not agreed to texts at that number (`sms_consent`, the directory's
 * `texting`) or replied STOP to the line ({@link textStopped}). Someone who
 * texted the line is answered without asking; everyone else in a group text
 * is texted only once they agreed.
 */
export let unagreed = async (
  host: SignupHost,
  g: Pick<Graph, 'get'>,
  line: string,
  numbers: string[],
): Promise<string[]> => {
  let dir = host.directory
  let refused = await Promise.all(numbers.map(async (number) => {
    let person = await dir.phoned(number)
    let agreed = person && (await dir.texting(person))?.number == number
    return !agreed || await textStopped(g, { from: number, to: line })
  }))
  return numbers.filter((_, i) => refused[i])
}

// A store names its calendar links from its app's address.
let linked = <T extends { calendar?: string }>(row: T, root: string): T =>
  row.calendar ? { ...row, calendar: new URL(row.calendar, root).href } : row

/** The space's apps whose store holds a form (@yaks/forms `form_held`):
 * the only ones a sign-up can reach. */
export let formApps = async (
  host: SignupHost,
  space: Space,
): Promise<App[]> =>
  (await host.directory.apps(space)).filter((a) =>
    a.forms && !a.trashed && a.version != null
  )

/** Whose registrations the form tools of a conversation keep, and the number
 * they came from: its person's, by text or on a call the carriers vouched for.
 * Anyone can show another's number on a call they did not vouch for, so what
 * is filled in there is that call's own, and opens no earlier answers. None
 * for someone no number is known for. */
export let formsAs = async (
  g: Pick<Graph, 'read'>,
  session: string,
  person: string,
  rooms: Parameters<typeof confirmOf>[1],
): Promise<{ person: string; phone: string } | undefined> => {
  let asked = (await lastAsked(g, session))?.asked as
    | Parameters<typeof confirmOf>[0] & { call?: string }
    | undefined
  let phone = asked?.channel == 'voice' ? confirmOf(asked, rooms) : undefined
  if (asked && phone) {
    if (asked.attested) return { person, phone }
    return asked.call
      ? { person: derivedEid(`operator-caller|${asked.call}`), phone }
      : undefined
  }
  let texted = await lastTexted(g, session)
  return texted ? { person, phone: texted } : undefined
}

/** One app's forms and the person's own entries on them, as its store tells
 * them (@yaks/forms/signup `read`). */
type Kept = { forms: object[]; entries: { calendar?: string }[] }

/** Ask the form door of an app's store, as the kernel vouching for who. */
let asked = async <T>(
  host: SignupHost,
  space: Space,
  app: App,
  who: { person: string; phone: string },
  args: Record<string, unknown>,
): Promise<T> =>
  await host.store(space, app).consume(
    '/signup',
    async (response) => {
      let result = await response.json() as T & { message?: string }
      if (!response.ok) {
        throw refuse('arguments', result.message ?? 'The form did not answer.')
      }
      return result
    },
    {
      method: 'POST',
      body: JSON.stringify({ ...args, ...who, space: space.eid }),
    },
    KERNEL,
  )

/** What the Operator knows of the space's forms as it talks with someone: what
 * each takes and who reads it, and what this person already sent. An app that
 * does not answer is reported and named, and the rest are told. None where
 * the space holds no form. */
export let formsTold = async (
  host: SignupHost,
  space: Space,
  who: { person: string; phone: string },
): Promise<string | undefined> => {
  let apps = await formApps(host, space)
  let missed: string[] = []
  let read = await Promise.all(apps.map(async (app) => {
    let got = await part(
      () => asked<Kept>(host, space, app, who, { op: 'read' }),
      (error) => caught(error, { request: 'forms told', space: space.slug }),
    )
    if (!got.ok) missed.push(app.title || app.slug)
    if (!got.ok) return []
    let at = appUrl(space, app, host.env), { forms, entries } = got.value
    return [{
      forms: forms.map((form) => ({ app: app.slug, ...form })),
      entries: entries.map((entry) => ({
        app: app.slug,
        ...linked(entry, at),
      })),
    }]
  }))
  let kept = read.flat()
  let forms = kept.flatMap((k) => k.forms)
  let entries = kept.flatMap((k) => k.entries)
  if (!forms.length && !entries.length && !missed.length) return
  return [
    `What people can send ${
      space.title || space.slug
    } through its forms, as they stand now. An entry is read by the owners and editors of its app, by the people its form emails when one arrives (\`emails\`, how many), and by whoever its form's own words in \`about\` name; an answer marked shared is also seen by the app's other people when \`shared_when\` holds. You send and change this person's entries with form_entry.`,
    ...forms.length ? [`Forms: ${JSON.stringify(forms)}`] : [],
    entries.length
      ? `What this person has already sent or begun, newest first, theirs alone: ${
        JSON.stringify(entries)
      }`
      : 'This person has sent nothing through them before.',
    ...missed.length
      ? [`The forms of ${missed.join(', ')} could not be read just now.`]
      : [],
  ].join('\n')
}

/** The Operator's hands on a form, bound to the person {@link formsAs} names:
 * every entry is theirs, whatever the call says. */
export let formTools = (
  host: SignupHost,
  space: Space,
  person: string,
  phone: string,
): Tool[] => {
  let ask = async (op: string, args: Record<string, unknown>) => {
    let target = { app: args.app, space: space.slug }
    apart(target)
    let app = (await formApps(host, space)).find((a) =>
      a.eid == target.app || a.slug == target.app
    )
    if (!app) {
      throw refuse('missing', 'No app of the space has a form by that name.')
    }
    return JSON.stringify(linked(
      await asked<{ calendar?: string }>(host, space, app, { person, phone }, {
        ...args,
        op,
      }),
      appUrl(space, app, host.env),
    ))
  }
  let string = { type: 'string' }
  let app = { ...string, description: 'the app the form is in' }
  return [
    {
      name: 'form_entry',
      description:
        "Send an entry to one of the space's forms for the person you are talking with, or change or withdraw one of theirs. Give the answers you have, in one call or several: with every required answer it is sent, and until then it is kept and the answer says what is missing. An answer is what they told you. A question marked `agrees` is their consent to be texted, which the law makes theirs alone to give, having heard its words.",
      parameters: {
        type: 'object',
        properties: {
          app,
          form: { ...string, description: 'the form, for a new entry' },
          entry: {
            ...string,
            description: 'their entry, to change or withdraw it',
          },
          answers: {
            type: 'object',
            additionalProperties: true,
            description:
              "answers by the question's own words; a repeating question takes a list of such objects; null leaves one blank",
          },
          withdraw: { type: 'boolean', description: 'take the entry back' },
        },
        required: ['app'],
      },
      deferred: false,
      run: (args) => ask('write', args),
    },
    {
      name: 'form_calendar',
      description:
        'The private calendar link of the events this person signed up for, on the website too. `replace` makes a new link and ends the old one.',
      parameters: {
        type: 'object',
        properties: { app, replace: { type: 'boolean' } },
        required: ['app'],
      },
      run: (args) => ask('calendar', args),
    },
  ]
}

/** Start every store a turn is told the forms of, whole, as their words
 * arrive: cold, the three stores one space's forms live in took up to 1.2 s
 * each to start (bug 6c530977). */
let formsWoken = (host: SignupHost, space: Space) =>
  background(
    formApps(host, space).then((apps) => {
      for (let app of apps) {
        wake(host.starter, storeName(space, app), background, { whole: true })
      }
    }).catch((error) => caught(error, { request: 'form store wake' })),
  )

/** A text to an app's own number that is no keyword: answered by the space's
 * Operator, in the sender's own conversation. */
export let appTexted = async (
  host: SignupHost,
  space: Space,
  arrival: Came,
  sender?: string,
): Promise<void> => {
  if (formKeyword(arrival.text) || !arrival.text.trim()) return
  formsWoken(host, space)
  let person = sender ?? await host.phonedIn(arrival.from)
  let { role } = await reachOf(host.directory, space, person)
  await host.textedOperator(space, person, arrival, { guest: !writes(role) })
}

/** Keep the line's opt-out where queued Operator answers can see it. */
export let controlText = async (
  host: SignupHost,
  space: Space,
  arrival: Arrival,
  person?: string,
): Promise<{ stopped: boolean }> => {
  person ??= await host.phonedIn(arrival.from)
  let response = await host.ask(space.eid)('/operator/control', {
    arrival,
  }, { 'x-yak-person': person })
  if (!response.ok) {
    throw new Error('Operator text control: ' + await response.text())
  }
  return await response.json() as { stopped: boolean }
}

/**
 * Who a text to a space's own number or inbound line is for (D-151808). A
 * text to an app's own number never gets here: it is that app's
 * (@yaks/operator/operator-text-arrivals `arrived`, @yaks/phone/app-texts). Here a carrier keyword (STOP,
 * START, HELP) is answered in the campaign's words, from anyone; nothing else
 * from a number that said STOP reaches a model; a group text is the group's
 * conversation (`group`, @yaks/operator/operator-text-arrivals `textedOperator`); someone who
 * writes in the space writes in their own conversation with its Operator,
 * which has their reach (`own`). Anyone else, a viewer or a stranger, is
 * answered by the space's guest helper in their own conversation, with only
 * their permissions (`guest`, @yaks/operator/operator-telling `outside`), told of the space's
 * forms and what they sent through them ({@link formsTold}). On a line
 * connected from someone's own account, whose senders are known only by a
 * number scoped to it (`scoped`, @yaks/phone/number-door `lineSender`) and may
 * be its owner, a stranger is answered only where the space holds a form for
 * them (`takes`); else their text is told to the space's owners (`told`).
 */
export let textRoute = (
  word: string | null,
  stopped: boolean,
  role: Role | null,
  { group = false, takes = false, scoped = false }: {
    group?: boolean
    takes?: boolean
    scoped?: boolean
  } = {},
): 'control' | 'quiet' | 'group' | 'own' | 'told' | 'guest' =>
  word
    ? 'control'
    : stopped
    ? 'quiet'
    : group
    ? 'group'
    : writes(role)
    ? 'own'
    : !role && scoped && !takes
    ? 'told'
    : 'guest'

/** A text to a space's own number or inbound line, sent where `textRoute`
 * says. `sender` is a connected line's scoped sender (@yaks/phone/number-door
 * `lineSender`). */
export let spaceArrived = async (
  host: SignupHost,
  space: Space,
  arrival: Came,
  sender?: string,
): Promise<void> => {
  let word = formKeyword(arrival.text)
  let { stopped } = await controlText(host, space, arrival, sender)
  let person = word || stopped
    ? ''
    : sender ?? await host.phonedIn(arrival.from)
  let { role } = person
    ? await reachOf(host.directory, space, person)
    : { role: null }
  let group = !!arrival.group?.length
  let takes = sender != null && !!person && !role && !group &&
    (await formApps(host, space)).length > 0
  let route = textRoute(word, stopped, role, {
    group,
    takes,
    scoped: sender != null,
  })
  if (route == 'quiet') return
  if (route == 'control') {
    return await controlReply(host, space, arrival, word as Keyword)
  }
  if (route == 'told') return await ownersTold(host, space, arrival)
  if (route == 'guest') formsWoken(host, space)
  await host.textedOperator(space, person, arrival, { guest: route != 'own' })
}

/**
 * A stranger's text to a line connected from someone's own account, in a
 * space with nothing to sign up for: kept with the line's texts
 * (`controlText`), and told to the Operator of each of the space's owners
 * (`tell`), who hears of it from the Operator, once however often its
 * provider brings it. Nobody answers it, since its sender,
 * known only by a number scoped to the line, may be the line's owner or
 * someone writing to them, and it counts against the space's budget as any
 * text that arrives does.
 */
export let ownersTold = async (
  host: SignupHost,
  space: Space,
  arrival: Came,
): Promise<void> => {
  let from = shown(arrival.from) || arrival.from
  for (let owner of await host.directory.owners(space)) {
    await host.tell(space, {
      to: owner,
      subject: `Text to ${shown(arrival.to) || arrival.to} from ${from}`,
      words: arrival.text,
      heard: true,
      id: `text|${arrival.via}:${arrival.id}|${owner}`,
    })
  }
  await host.counted(space, costOf(arrival.text))
}

/** The carrier's required keyword answer, outside the model's conversation,
 * in the words of the number it reached (@yaks/connections/own-numbers `repliesOf`). */
export let controlReply = async (
  host: SignupHost,
  space: Space,
  arrival: Came,
  word: Keyword,
): Promise<void> => {
  try {
    await host.answerText(
      space,
      {
        address: arrival.from,
        reply_to: arrival.to,
        via: arrival.via,
        channel: 'control',
      },
      replies(
        space.title || space.slug,
        await host.repliesOf(arrival.to),
      )[word],
    )
  } catch (error) {
    if (!(error instanceof Blocked)) throw error
  }
}
