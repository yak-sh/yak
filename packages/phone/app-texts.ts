// An app's texts. A text it sends is a row, `text{}` + `doc{body}` +
// `deliver{to}`, which ./effects.ts hands to the texter here; a text that
// arrives at its number is a row it reads.
//
// It texts from its own number, else in a paid space from a shared pool
// (./pool.ts), else in its pilot from the host's own number, and then only to
// someone who agreed to the host's texts. What a text costs is the host's to
// charge: one its budget cannot pay is `Undeliverable` in the budget's words.
import { part } from '@yaks/effects/progress'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { type Texter, Undeliverable, Unsent } from '@yaks/host/senders'
import { type Line as Query, line } from '@yaks/query'
import { caught } from '@yaks/workerd/defects'
import { confirmation, hasStopped, kept } from './received.ts'
import { type Replies, replies } from './replies.ts'
import {
  type Arrival,
  Blocked,
  type Keyword,
  keyword,
  type Sender,
  type Text,
} from './text.ts'

/** Why a text from an app of a free space without a number of its own did
 * not go. */
export let PILOT: string =
  "This app has no number of its own yet, so it texts only people who agreed to texts from yaks.app. On a paid plan it texts everyone from yaks.app's shared numbers, or from a number of its own once one is registered."

/**
 * The number a text leaves from: the one a keyword's answer is owed from,
 * else the app's own, else one of the shared pool's in a paid space. With none
 * of those it goes from the platform's (null), and only to a number that
 * agreed to the platform's texts.
 */
export let sentBy = async (
  text: Text,
  number: string | null,
  paid: boolean,
  lines: {
    pooled: (to: string) => Promise<{ number: string; via?: string }>
    agreed: (to: string) => Promise<string | undefined>
  },
): Promise<{ from: string | null; via?: string }> => {
  let from = text.confirmation ? text.from ?? null : number || null
  if (!from && paid) {
    let line = await lines.pooled(text.to)
    return { from: line.number, via: line.via }
  }
  if (!from && await lines.agreed(text.to) != text.to) {
    throw new Blocked(PILOT)
  }
  return { from, via: text.confirmation?.via }
}

/** The space an app texts for, as its host lends it for one text. */
export type AppSpace = {
  /** whether its plan pays for the shared pool */
  paid: boolean
  pooled: (to: string) => Promise<{ number: string; via?: string }>
  /** the number whoever wears `to` agreed to the host's texts at */
  agreed: (to: string) => Promise<string | undefined>
  /** the line that texts from a number, and whether the space pays for it */
  lineFor: (
    from: string,
    via?: string,
  ) => Promise<{ phone: Texter; paid: boolean }>
  /** a phone whose texts are paid from the space's budget */
  charged: (phone: Texter) => Texter
  /** whether an error is that budget's refusal */
  unpaid: (error: unknown) => boolean
  /** count a text on the space, whatever its budget says */
  counted: (text: string) => Promise<unknown>
}

/** The texter an app's store sends through: from `number`, the app's own as
 * its store last heard it, where it has one. */
export let appTexter = (
  number: () => string | null,
  space: () => Promise<AppSpace>,
): Sender => {
  // The line a text goes by, chosen the same way for its send and for asking
  // later whether a send its provider did not answer went.
  let route = async (text: Text) => {
    let at = await space()
    let { from, via } = await sentBy(text, number(), at.paid, at)
    let { phone, paid } = await at.lineFor(from ?? '', via)
    let asked = { to: text.to, text: text.text, ...(from ? { from } : {}) }
    return { at, from, phone, paid, asked }
  }
  let paying = async (text: Text) => {
    let { at, from, phone, paid, asked } = await route(text).catch((error) => {
      if (
        error instanceof Blocked || error instanceof Undeliverable ||
        error instanceof Unsent
      ) throw error
      caught(error, { request: 'choose texting line' })
      throw new Unsent('Waiting for the texting line')
    })
    let count = async () => {
      if (!paid || !text.confirmation) return
      await at.counted(asked.text).catch((error) =>
        caught(error, { request: 'count keyword reply' })
      )
    }
    return {
      at,
      from,
      asked,
      count,
      phone: paid && !text.confirmation ? at.charged(phone) : phone,
    }
  }
  return {
    send: async (text) => {
      let { at, from, phone, asked, count } = await paying(text)
      let receipt = await phone.send(asked).catch((error) => {
        throw at.unpaid(error) ? new Undeliverable(error.message) : error
      })
      await count()
      return { ...receipt, ...(from ? { from } : {}) }
    },
    went: async (text, since) => {
      let { from, phone, asked, count } = await paying(text)
      let receipt = await phone.went?.(asked, since) ?? null
      if (receipt) await count()
      return receipt && { ...receipt, ...(from ? { from } : {}) }
    },
  }
}

/** The row a number that opted in is kept as when nobody in the app wore
 * it, derived from it so a JOIN posted twice keeps one. */
export let joinerEid = (number: string): string =>
  derivedEid(JSON.stringify(['texted-join', number]))

/** Whether a text is for sign-up and not the office: from a number the app
 * does not know, or asking to JOIN something by name ("JOIN prayer list";
 * JOIN alone is a keyword), and not from a number that said STOP. */
export let signsUp = (
  text: string,
  known: boolean,
  stopped: boolean,
): boolean => !stopped && (!known || /^\W*join\b/i.test(text))

/**
 * What a text that arrived at an app's number writes, and whether it goes on
 * to sign-up. `known` is what the store already holds: who wears the sender's
 * number, whether it said STOP before, and whether this text was posted
 * before. `words` answers the keywords; with none, nothing may answer and the
 * text is only kept.
 */
export let heard = async (
  arrival: Arrival,
  known: { people: string[]; stopped: boolean; again: boolean },
  words: (() => Promise<Record<Keyword, string>>) | null,
): Promise<{ bundles: Bundle[]; signup: boolean }> => {
  let { people, stopped, again } = known
  let word = keyword(arrival.text, stopped)
  // Someone who opts in is kept as the number they opted in from, so their
  // consent has someone to be on.
  let joining = word == 'start' && !people.length
    ? [{
      entity: { eid: joinerEid(arrival.from) },
      phone: { number: arrival.from },
    }]
    : []
  return {
    bundles: [
      ...joining,
      ...words && word && !again
        ? [confirmation(arrival, (await words())[word])]
        : [],
      ...kept(
        arrival,
        [...people, ...joining.map((p) => p.entity.eid)],
        stopped,
      ),
    ],
    signup: !!words && !word &&
      signsUp(arrival.text, people.length > 0, stopped),
  }
}

/** What a host lends an app that a text arrived for. */
export type AppInbox = {
  /** the app's store, read and written as the host */
  graph: {
    query: (query: Query) => Promise<Bundle[]>
    apply: (bundles: Bundle[]) => Promise<unknown>
  }
  /** who the number's keyword answers name */
  name: string
  /** the words the number's campaign registered */
  repliesOf: (number: string) => Promise<Replies>
  /** bring a text that is for sign-up there */
  signup: (arrival: Arrival & { via: string }) => Promise<unknown>
}

// Who to call or write to for help, as the app keeps it in its own store:
// `help{contact}` on any row. An app that declares no such word has none.
let contactOf = async (graph: AppInbox['graph']) => {
  try {
    let [row] = await graph.query(line`.help&*`)
    return String(
      (row?.help as { contact?: string } | undefined)?.contact ?? '',
    )
  } catch (error) {
    if ((error as Error).name == 'Unknown') return ''
    throw error
  }
}

/**
 * A text that arrived at an app's number, kept in its store with what it says
 * of its sender's consent. A keyword is answered at once in the number's own
 * words, before the app's code or any agent sees it. One nothing may answer
 * (`answered` false), the host's own text, is only kept.
 */
export let appArrived = async (
  host: AppInbox,
  arrival: Arrival,
  answered = true,
): Promise<void> => {
  let { graph } = host
  let from = arrival.from
  let people = await graph.query(line`.phone.number=${from}`)
  // What this number said before this text decides whether a YES opts it in.
  let stopped = await hasStopped(graph.query, { from, except: arrival })
  // A provider posts a text again until it is answered; the keyword's answer
  // goes once, with the first.
  let again = (await graph.query(
    line`.text.message_id=${arrival.id}&.text.from=${from}`,
  )).length > 0
  let words = async () => {
    let [registered, office] = await Promise.all([
      part(
        () => host.repliesOf(arrival.to),
        (error) => caught(error, { request: 'keyword replies' }),
      ),
      part(
        () => contactOf(graph),
        (error) => caught(error, { request: 'keyword contact' }),
      ),
    ])
    return replies(
      host.name,
      registered.ok ? registered.value : {},
      office.ok ? office.value : '',
    )
  }
  let { bundles, signup } = await heard(
    arrival,
    { people: people.map((p) => p.entity.eid), stopped, again },
    answered ? words : null,
  )
  await graph.apply(bundles)
  // The text is kept either way.
  if (signup) await host.signup({ ...arrival, via: arrival.via ?? '' })
}
