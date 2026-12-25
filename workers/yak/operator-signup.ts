import type { Tool } from '@yaks/session'
import type { Arrival, Keyword } from '@yaks/phone'
import { Blocked, keyword } from '@yaks/phone'
import { formKeyword } from '@yaks/forms/text'
import { type Bundle, derivedEid, type Graph } from '@yaks/graph'
import { appStore, directoryOf, storeName, url as urlOf } from './directory.ts'
import type { Role, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { lentStore } from './machine.ts'
import { KERNEL } from '@yaks/store/meta'
import { apart } from './tool.ts'
import { refuse } from '@yaks/tools/arguments'
import { builderOf, SPACE } from './build-door.ts'
import { requestId } from './operator-channels.ts'
import { phonedIn, textedOperator } from './operator-texts.ts'
import { reachOf } from '@yaks/operator/operator-beyond'
import { writes } from '@yaks/member'
import { background, caught } from '@yaks/workerd/defects'
import { wake } from '@yaks/store/starting'

let consentAt = (arrival: Pick<Arrival, 'from' | 'to'>) =>
  derivedEid(JSON.stringify(['text-consent', arrival.from, arrival.to]))

/** STOP survives without granting a first-time texter any announcement consent. */
export let textControl = (arrival: Arrival): Bundle[] => {
  let word = keyword(arrival.text)
  return word == 'stop' || word == 'start'
    ? [{
      entity: { eid: consentAt(arrival) },
      cancelled: word == 'stop' ? {} : null,
    }]
    : []
}

export let textStopped = async (
  g: Pick<Graph, 'get'>,
  arrival: Pick<Arrival, 'from' | 'to'>,
) => !!(await g.get([consentAt(arrival)], ['cancelled']))[0]?.cancelled

/**
 * Of `numbers`, those the space's number `line` may not text unasked: whoever
 * has not agreed to texts at that number (`sms_consent`, directory.ts
 * `texting`) or replied STOP to the line ({@link textStopped}). Someone who
 * texted the line is answered without asking; everyone else in a group text
 * is texted only once they agreed.
 */
export let unagreed = async (
  env: Env,
  g: Pick<Graph, 'get'>,
  line: string,
  numbers: string[],
) => {
  let dir = directoryOf(env.STORE)
  let refused = await Promise.all(numbers.map(async (number) => {
    let person = await dir.phoned(number)
    let agreed = person && (await dir.texting(person))?.number == number
    return !agreed || await textStopped(g, { from: number, to: line })
  }))
  return numbers.filter((_, i) => refused[i])
}

export let SIGNUP =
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
export let formApps = async (env: Env, space: Space) =>
  (await directoryOf(env.STORE).apps(space)).filter((a) =>
    a.forms && !a.trashed && a.version != null
  )

/** Form operations, bound to the vouched person's identity. */
export let signupTools = (
  env: Env,
  space: Space,
  person: string,
  phone: string,
): Tool[] => {
  let ask = async (op: string, args: Record<string, unknown>) => {
    let target = { app: args.app, space: space.slug }
    apart(target)
    // Only an app whose store holds a form can answer; any other is not woken.
    let all = await formApps(env, space)
    let selected = target.app
      ? all.filter((a) => a.eid == target.app || a.slug == target.app)
      : all
    if (target.app && !selected.length) {
      throw refuse('missing', 'No such sign-up app.')
    }
    let out = await Promise.all(selected.map(async (app) => {
      let value = await appStore(env.STORE, space, app, env).consume(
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
      return { app: app.slug, result: linked(value, urlOf(space, app, env)) }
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
      'Start or resume your registration for this form. Returns next, the only question to ask now.',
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
let formsWoken = (env: Env, space: Space) =>
  background(
    formApps(env, space).then((apps) => {
      for (let app of apps) {
        wake(lentStore(env), storeName(space, app), background, { whole: true })
      }
    }).catch((error) => caught(error, { request: 'sign-up store wake' })),
  )

/** A reply-only form request, with a stable provider receipt for redelivery. */
export let signupArrived = async (
  env: Env,
  space: Space,
  arrival: Arrival & { via: string },
  person?: string,
) => {
  if (formKeyword(arrival.text) || !arrival.text.trim()) return false
  formsWoken(env, space)
  person ??= await phonedIn(env, arrival.from)
  let response = await builderOf(env, space.eid)(() =>
    new Request('https://builder/operator/signup', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yak-person': person,
        'x-yak-kernel': '1',
        [SPACE]: space.eid,
      },
      body: JSON.stringify({
        say: arrival.text,
        request: {
          channel: 'signup',
          address: arrival.from,
          reply_to: arrival.to,
          via: arrival.via,
        },
        options: { id: requestId(space.eid, `${arrival.via}:${arrival.id}`) },
      }),
    })
  )
  if (!response.ok) {
    throw new Error('Operator sign-up intake failed: ' + await response.text())
  }
  await response.body?.cancel()
  return response.status == 202
}

/** Keep the line's opt-out where queued Operator answers can see it. */
export let controlText = async (
  env: Env,
  space: Space,
  arrival: Arrival,
  person?: string,
) => {
  person ??= await phonedIn(env, arrival.from)
  let response = await builderOf(env, space.eid)(() =>
    new Request('https://builder/operator/control', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yak-kernel': '1',
        'x-yak-person': person,
        [SPACE]: space.eid,
      },
      body: JSON.stringify({ arrival }),
    })
  )
  if (!response.ok) {
    throw new Error('Operator text control: ' + await response.text())
  }
  return await response.json() as { stopped: boolean }
}

/**
 * Who a text to a space's own number or inbound line is for (D-151808). A
 * text to an app's own number never gets here: it is that app's
 * (operator-texts.ts `arrived`, app-texts.ts). Here a carrier keyword (STOP,
 * START, HELP) is answered in the campaign's words, from anyone; nothing else
 * from a number that said STOP reaches a model; a group text is the group's
 * conversation (`group`, operator-texts.ts `textedOperator`); someone who
 * writes in the space writes in their own conversation with its Operator,
 * which has their reach (`own`). A stranger signs up, with only the form
 * tools, where the line `signs` people up: its campaign or verification
 * stands and the space holds a form. On a line connected from someone's own
 * account, whose senders are known only by a number scoped to it (`scoped`,
 * operator-line.ts `lineSender`) and may be its owner, a stranger's text is
 * told to the space's owners (`told`). Anyone else, a viewer or a stranger,
 * is answered by the space's guest helper in their own conversation, with
 * only their permissions (`guest`, @yaks/operator/operator-telling `outside`), the sign-up tools
 * beside it where the space holds a form (@yaks/operator/operator-runtime `roster`).
 */
export let textRoute = (
  word: string | null,
  stopped: boolean,
  role: Role | null,
  { group = false, signs = false, scoped = false } = {},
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
 * says. `sender` is a connected line's scoped sender (operator-line.ts
 * `lineSender`), and a `personal` number one approved only for texts to people
 * who know it (@yaks/phone/resale `many`), which signs nobody up. */
export let spaceArrived = async (
  env: Env,
  space: Space,
  arrival: Arrival & { via: string },
  sender?: string,
  { personal = false } = {},
) => {
  let word = formKeyword(arrival.text)
  let { stopped } = await controlText(env, space, arrival, sender)
  let person = word || stopped
    ? ''
    : sender ?? await phonedIn(env, arrival.from)
  let { role } = person
    ? await reachOf(directoryOf(env.STORE), space, person)
    : { role: null }
  let group = !!arrival.group?.length
  let signs = !!person && !role && !group && !personal &&
    (await formApps(env, space)).length > 0
  let route = textRoute(word, stopped, role, {
    group,
    signs,
    scoped: sender != null,
  })
  if (route == 'quiet') return
  if (route == 'control') {
    return await controlReply(env, space, arrival, word as Keyword)
  }
  if (route == 'told') return await ownersTold(env, space, arrival)
  if (route == 'signup') {
    if (await signupArrived(env, space, arrival, person)) {
      let { countedTexts } = await import('./meter.ts')
      let { costOf } = await import('./text-spend.ts')
      await countedTexts(env, space, costOf(arrival.text))
    }
    return
  }
  await textedOperator(env, space, person, arrival, { guest: route != 'own' })
}

/**
 * A stranger's text to a line connected from someone's own account, in a
 * space with nothing to sign up for: kept with the line's texts
 * (`controlText`), and told to the Operator of each of the space's owners
 * (build-door.ts `tell`), who hears of it from the Operator, once however
 * often its provider brings it. Nobody answers it, since its sender,
 * known only by a number scoped to the line, may be the line's owner or
 * someone writing to them, and it counts against the space's budget as any
 * text that arrives does.
 */
export let ownersTold = async (
  env: Env,
  space: Space,
  arrival: Arrival & { via: string },
) => {
  let { shown } = await import('@yaks/phone')
  let { tell } = await import('./build-door.ts')
  let from = shown(arrival.from) || arrival.from
  for (let owner of await directoryOf(env.STORE).owners(space)) {
    await tell(env, space, {
      to: owner,
      subject: `Text to ${shown(arrival.to) || arrival.to} from ${from}`,
      words: arrival.text,
      heard: true,
      id: `text|${arrival.via}:${arrival.id}|${owner}`,
    })
  }
  let { countedTexts } = await import('./meter.ts')
  let { costOf } = await import('./text-spend.ts')
  await countedTexts(env, space, costOf(arrival.text))
}

/** The carrier's required keyword answer, outside the model's conversation,
 * in the words of the number it reached (operator-line.ts `repliesOf`). */
export let controlReply = async (
  env: Env,
  space: Space,
  arrival: Arrival & { via: string },
  word: Keyword,
) => {
  let { replies } = await import('@yaks/phone')
  let { answerText, repliesOf } = await import('./operator-line.ts')
  try {
    await answerText(
      env,
      space,
      {
        address: arrival.from,
        reply_to: arrival.to,
        via: arrival.via,
        channel: 'control',
      },
      replies(
        space.title || space.slug,
        await repliesOf(env, arrival.to),
      )[word],
    )
  } catch (error) {
    if (!(error instanceof Blocked)) throw error
  }
}
