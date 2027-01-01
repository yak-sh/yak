// Signing up by text: the tools a texted conversation fills a form with, and
// where a text to a space's own number goes. The form's own progress is
// @yaks/forms/signup's, asked at the app's store.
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
import { refuse } from '@yaks/tools/arguments'
import { background, caught } from '@yaks/workerd/defects'
import { lastAsked, lastTexted } from './operator-arrival.ts'
import { reachOf } from './operator-beyond.ts'
import { requestId } from './operator-letters.ts'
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

/** What the Operator is told of a turn that signs someone up by text. */
export let SIGNUP: string =
  'You are helping this person sign up by text. Only use the sign-up tools, directly. List the open forms and their own registrations to find what they want or resume where they stopped. The registration is the whole progress of the conversation: read it each turn, even if the transcript says something different. Ask only the question returned by next, in its own words, with its choices and hint. Required questions come first. Tell them each optional question can be skipped by replying skip, and record that as null. Record an answer only when the person gave it; never infer agreement to announcements or other text consent. Repeat groups take arrays of answer objects; ask how many entries, then their questions as next returns them. After required answers are complete, explain that they are signed up and offer the remaining optional questions. Once next is null, give the form’s thanks. Reply briefly in plain text. You only answer the text you received; never start a text, delegate, set a wake-up, subscribe, or change anything outside their own registrations and private calendar link.'

let linked = (value: unknown, root: string): unknown => {
  if (Array.isArray(value)) return value.map((row) => linked(row, root))
  return value && typeof value == 'object' && 'calendar' in value &&
      typeof value.calendar == 'string'
    ? { ...value, calendar: new URL(value.calendar, root).href }
    : value
}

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

/** Form operations, bound to the person {@link formsAs} names. */
export let signupTools = (
  host: SignupHost,
  space: Space,
  person: string,
  phone: string,
): Tool[] => {
  let ask = async (op: string, args: Record<string, unknown>) => {
    let target = { app: args.app, space: space.slug }
    apart(target)
    // Only an app whose store holds a form can answer; any other is not woken.
    let all = await formApps(host, space)
    let selected = target.app
      ? all.filter((a) => a.eid == target.app || a.slug == target.app)
      : all
    if (target.app && !selected.length) {
      throw refuse('missing', 'No such sign-up app.')
    }
    let out = await Promise.all(selected.map(async (app) => {
      let value = await host.store(space, app).consume(
        '/signup',
        async (response) => {
          let result = await response.json() as { message?: string }
          if (!response.ok) {
            throw refuse('arguments', result.message ?? 'Sign-up failed.')
          }
          return result
        },
        {
          method: 'POST',
          body: JSON.stringify({
            ...args,
            op,
            person,
            phone,
            space: space.eid,
          }),
        },
        KERNEL,
      )
      return {
        app: app.slug,
        result: linked(value, appUrl(space, app, host.env)),
      }
    }))
    return JSON.stringify(
      out.filter(({ result }) => !Array.isArray(result) || result.length > 0),
    )
  }
  let string = { type: 'string' }
  let tool = (
    name: string,
    description: string,
    properties = {},
    required: string[] = [],
  ): Tool => ({
    name: 'signup_' + name,
    description,
    parameters: { type: 'object', properties, required },
    // A sign-up turn is about these, so they are sent whole.
    deferred: false,
    run: (args) => ask(name, args),
  })
  return [
    tool(
      'forms',
      'List the open forms in this space; only public form descriptions are returned.',
    ),
    tool(
      'start',
      'Fill in this form for the person, or go on with one they left unfinished. A finished one stays as it is and this starts another, as the form does on the web. Returns next, the only question to ask now.',
      { app: string, form: string },
      ['app', 'form'],
    ),
    tool(
      'answer',
      'Record the person’s answer to next and return the next question still owed. Use null only when they skip an optional question. Supply the exact path returned by next.',
      {
        app: string,
        registration: string,
        path: { type: 'array', items: { type: ['string', 'number'] } },
        value: {},
      },
      ['app', 'registration', 'path', 'value'],
    ),
    tool(
      'mine',
      'Show only this person’s registrations, their private calendar link and the next question each still owes.',
    ),
    tool(
      'calendar',
      'Get the person’s private calendar link for their registrations, including website sign-ups matched by their verified phone. A registration id is optional. Set replace to true only when they ask for a new link; the previous link then stops working.',
      { app: string, registration: string, replace: { type: 'boolean' } },
      ['app'],
    ),
  ]
}

/** Start every store the sign-up tools ask, whole, while the turn's first
 * model call runs: cold, the three stores one space's forms live in took up to
 * 1.2 s each to start inside signup_mine (bug 6c530977). */
let formsWoken = (host: SignupHost, space: Space) =>
  background(
    formApps(host, space).then((apps) => {
      for (let app of apps) {
        wake(host.starter, storeName(space, app), background, { whole: true })
      }
    }).catch((error) => caught(error, { request: 'sign-up store wake' })),
  )

/** A reply-only form request, with a stable provider receipt for redelivery. */
export let signupArrived = async (
  host: SignupHost,
  space: Space,
  arrival: Came,
  person?: string,
): Promise<boolean> => {
  if (formKeyword(arrival.text) || !arrival.text.trim()) return false
  formsWoken(host, space)
  person ??= await host.phonedIn(arrival.from)
  let response = await host.ask(space.eid)('/operator/signup', {
    say: arrival.text,
    request: {
      channel: 'signup',
      address: arrival.from,
      reply_to: arrival.to,
      via: arrival.via,
    },
    options: { id: requestId(space.eid, `${arrival.via}:${arrival.id}`) },
  }, { 'x-yak-person': person })
  if (!response.ok) {
    throw new Error('Operator sign-up intake failed: ' + await response.text())
  }
  await response.body?.cancel()
  return response.status == 202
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
 * which has their reach (`own`). A stranger signs up, with only the form
 * tools, where the line `signs` people up: its campaign or verification
 * stands and the space holds a form. On a line connected from someone's own
 * account, whose senders are known only by a number scoped to it (`scoped`,
 * @yaks/phone/number-door `lineSender`) and may be its owner, a stranger's text is
 * told to the space's owners (`told`). Anyone else, a viewer or a stranger,
 * is answered by the space's guest helper in their own conversation, with
 * only their permissions (`guest`, @yaks/operator/operator-telling `outside`), the sign-up tools
 * beside it where the space holds a form (@yaks/operator/operator-runtime `roster`).
 */
export let textRoute = (
  word: string | null,
  stopped: boolean,
  role: Role | null,
  { group = false, signs = false, scoped = false }: {
    group?: boolean
    signs?: boolean
    scoped?: boolean
  } = {},
): 'control' | 'quiet' | 'group' | 'own' | 'signup' | 'told' | 'guest' =>
  word
    ? 'control'
    : stopped
    ? 'quiet'
    : group
    ? 'group'
    : writes(role)
    ? 'own'
    : role
    ? 'guest'
    : signs
    ? 'signup'
    : scoped
    ? 'told'
    : 'guest'

/** A text to a space's own number or inbound line, sent where `textRoute`
 * says. `sender` is a connected line's scoped sender (@yaks/phone/number-door
 * `lineSender`), and a `personal` number one approved only for texts to people
 * who know it (@yaks/phone/resale `many`), which signs nobody up. */
export let spaceArrived = async (
  host: SignupHost,
  space: Space,
  arrival: Came,
  sender?: string,
  { personal = false }: { personal?: boolean } = {},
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
  let signs = !!person && !role && !group && !personal &&
    (await formApps(host, space)).length > 0
  let route = textRoute(word, stopped, role, {
    group,
    signs,
    scoped: sender != null,
  })
  if (route == 'quiet') return
  if (route == 'control') {
    return await controlReply(host, space, arrival, word as Keyword)
  }
  if (route == 'told') return await ownersTold(host, space, arrival)
  if (route == 'signup') {
    if (await signupArrived(host, space, arrival, person)) {
      await host.counted(space, costOf(arrival.text))
    }
    return
  }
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
