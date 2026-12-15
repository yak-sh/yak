// An app's texts (T-138037), the way its mail goes (post.ts, inbox.ts): a
// text is a row the app writes, `text{}` + `doc{body}` + `deliver{to}`, and
// @yaks/phone's `text_post` hands it to the texter here; a text that arrives
// at the app's number is a row it reads, written at the kernel's door with
// nobody on it.
//
// The app's number is its directory row's `phone{number}`, which an owner
// writes by putting a number the space bought on the app (numbers.ts
// `number_assign`). Until then an app in a paid space texts from the
// platform's shared pool of numbers (text-pool.ts), and one in a free space
// is in its pilot: its texts leave from the platform's toll-free number
// (operator-texts.ts `texter`), and only to someone who agreed to the
// platform's own texts.
//
// A local number with no 10DLC campaign has its texts to many people
// blocked by US carriers. The app's page asks `./api/line` (`lineAnswer`)
// for its number and the campaign recorded beside it, and says so before a
// group send; it never refuses one, since a reply to one person goes the
// same way.
//
// Every text that leaves spends from the space's one budget (text-spend.ts).
// One the budget cannot pay is `Undeliverable` in the budget's words, as a
// letter over the month's allowance is: the outcome on the text, no fault.
import { appReads } from '@yaks/platform/app-authority'
import { line } from '@yaks/query'
import { type Bundle, derivedEid } from '@yaks/graph'
import type { Answer } from './apps.ts'
import {
  type Arrival,
  Blocked,
  kept,
  keyword,
  replies,
  type Sender,
  stoppedBy,
  type Text,
} from '@yaks/phone'
import { appStore, directoryOf } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { KERNEL, type Meta, metaOf } from '@yaks/platform/meta'
import { countedTexts } from './meter.ts'
import { charged, costOf, unpaid } from './text-spend.ts'
import { Undeliverable } from '@yaks/host/senders'
import { paid as paidFor } from '@yaks/platform/plans'
import { pooled } from './text-pool.ts'

/** Why a text from an app of a free space without a number of its own did
 * not go. */
export let PILOT =
  "This app has no number of its own yet, so it texts only people who agreed to texts from yaks.app. On a paid plan it texts everyone from yaks.app's shared numbers, or from a number of its own once one is registered."

/**
 * The texter an app's store sends through: from the app's own number, as
 * the store last heard it from the directory (`number`, empty for none);
 * else, in a paid space, from a number in the platform's shared pool
 * (text-pool.ts); else in its pilot from the platform's. Counted against the
 * space it stands in (`space`, its eid). `app` is the app's eid.
 */
export let appTexter = (
  env: Env,
  number: () => string | null,
  space: () => string | null,
  app: () => string | null,
): Sender => {
  // The line a text goes by, chosen the same way for its send and for
  // asking later whether a send its provider did not answer went.
  let route = async (text: Text) => {
    let dir = directoryOf(env.STORE)
    let at = await dir.at(space() ?? '')
    if (!at) throw new Error('this store cannot name its space')
    let from = number() || null
    let via: string | undefined
    if (!from && paidFor(at.tier)) {
      let line = await pooled(env, app() ?? '', text.to)
      from = line.number
      via = line.via
    } else if (!from) {
      let person = await dir.phoned(text.to)
      let agreed = person ? await dir.texting(person) : null
      if (agreed?.number != text.to) throw new Blocked(PILOT)
    }
    let { lineFor } = await import('./operator-line.ts')
    let { phone, paid } = await lineFor(env, at, from ?? '', via)
    let asked = { to: text.to, text: text.text, ...(from ? { from } : {}) }
    return { at, from, phone, paid, asked }
  }
  // The line's texter, paid from the space's budget when the platform pays
  // for the line: a send held and charged, a late-found one charged.
  let paying = async (text: Text) => {
    let { at, from, phone, paid, asked } = await route(text)
    return { from, asked, phone: paid ? charged(env, at, phone) : phone }
  }
  return {
    send: async (text) => {
      let { from, phone, asked } = await paying(text)
      let receipt = await phone.send(asked).catch((error) => {
        throw unpaid(error) ? new Undeliverable(error.message) : error
      })
      return { ...receipt, ...(from ? { from } : {}) }
    },
    went: async (text, since) => {
      let { from, phone, asked } = await paying(text)
      let receipt = await phone.went?.(asked, since) ?? null
      return receipt && { ...receipt, ...(from ? { from } : {}) }
    },
  }
}

/**
 * `GET ./api/line`: the number the app texts from, as the directory gives
 * it, and the 10DLC campaign recorded beside it (operator-line.ts
 * `campaignOf`); null for either it has none of. Anyone who reads the app
 * may ask.
 */
export let lineAnswer: Answer = async (
  { req, env, path, app, who, refuse, json },
) => {
  if (path != '/line') return null
  if (req.method != 'GET') return json(405, 'method_not_allowed')
  if (!appReads(app.access, who)) return await refuse('not_a_reader')
  let number = app.phone || null
  let { campaignOf } = await import('./operator-line.ts')
  return Response.json({
    number,
    campaign: number ? await campaignOf(env, number) : null,
  })
}

/**
 * Who to call or write to for help, as the app keeps it in its own store:
 * `help{contact}` on any row. An app that declares no such word has none to
 * give.
 */
let contactOf = async (graph: Meta) => {
  try {
    let [row] = await graph.query('.help&*', { trusted: true })
    return String(
      (row?.help as { contact?: string } | undefined)?.contact ?? '',
    )
  } catch (error) {
    if ((error as Error).name == 'Unknown') return ''
    throw error
  }
}

/** The row a number that opted in is kept as when nobody in the app wore
 * it, derived from it so a JOIN posted twice keeps one. */
export let joinerEid = (number: string) =>
  derivedEid(JSON.stringify(['texted-join', number]))

/** Whether a text is for sign-up and not the office: from a number the app
 * does not know, or asking to JOIN something by name ("JOIN prayer list";
 * JOIN alone is a keyword), and not from a number that said STOP. */
export let signsUp = (text: string, known: boolean, stopped: boolean) =>
  !stopped && (!known || /^\W*join\b/i.test(text))

/**
 * A text that arrived at an app's own number, kept in its store: the text,
 * the end of consent for everyone there with the sender's number when it
 * says STOP, and their consent when it says JOIN or START, a number nobody
 * there has kept as a row of its own that wears it. A keyword is answered at
 * once in the number's own words (operator-line.ts `repliesOf`), sent from
 * the app's number and kept beside it, before the app's code or any Operator
 * sees it. Any other text from a number the app does not know, or one that
 * asks to JOIN something by name, goes on to sign-up (operator-signup.ts),
 * unless the number said STOP. One nothing may answer, the platform's own
 * text (operator-texts.ts `arrived`), is only kept.
 */
export let appArrived = async (
  env: Env,
  to: { space: Space; app: App },
  arrival: Arrival,
  sender?: string,
  answered = true,
) => {
  let graph = metaOf(appStore(env.STORE, to.space, to.app, env), KERNEL)
  let from = arrival.from
  let people = await graph.query(line`.phone.number=${from}`, {
    trusted: true,
  })
  // What this number said before this text decides whether a YES opts it in.
  let before =
    (await graph.query(line`.text.from=${from}&?doc`, { trusted: true }))
      .map((t) => ({
        ...t.text as { message_id?: string; at?: string },
        body: (t.doc as { body?: string } | undefined)?.body,
      }))
      .filter((t) => t.message_id != arrival.id)
      .sort((a, b) => String(a.at).localeCompare(String(b.at)))
      .map((t) => String(t.body ?? ''))
  let stopped = stoppedBy(before)
  // A provider posts a text again until it is answered; the keyword's answer
  // goes once, with the first.
  let again = (await graph.query(
    line`.text.message_id=${arrival.id}&.text.from=${from}`,
    { trusted: true },
  )).length > 0
  let word = keyword(arrival.text, stopped)
  // Someone who opts in is kept as the number they opted in from, so their
  // consent has someone to be on.
  let joining = word == 'start' && !people.length
    ? [{ entity: { eid: joinerEid(from) }, phone: { number: from } }]
    : []
  await graph.apply([
    ...joining,
    ...kept(
      arrival,
      [...people, ...joining].map((p) => p.entity.eid),
      stopped,
    ),
  ], KERNEL)
  if (!answered) return
  if (!word) {
    if (!signsUp(arrival.text, people.length > 0, stopped)) return
    // A stranger, or anyone asking to join, is signing up (the Operator's
    // form sign-up), not writing to the office; the text is kept either way.
    let { signupArrived } = await import('./operator-signup.ts')
    await signupArrived(
      env,
      to.space,
      { ...arrival, via: arrival.via ?? '' },
      sender,
    )
    return
  }
  if (again) return
  let { repliesOf } = await import('./operator-line.ts')
  let said = replies(
    to.space.title || to.space.slug,
    await repliesOf(env, arrival.to),
    await contactOf(graph),
  )[word]
  let answer: Bundle = {
    entity: { eid: crypto.randomUUID() },
    doc: { body: said },
    text: { from: arrival.to, to: arrival.from },
  }
  // The answer a carrier requires goes whatever the budget says, and is
  // counted all the same.
  try {
    let { lineFor } = await import('./operator-line.ts')
    let { phone, paid } = await lineFor(
      env,
      to.space,
      arrival.to,
      arrival.via,
    )
    let { id } = await phone.send({
      to: arrival.from,
      text: said,
      from: arrival.to,
    })
    if (paid) await countedTexts(env, to.space, costOf(said))
    answer.text = {
      ...answer.text as object,
      ...(id ? { message_id: id } : {}),
      ...(arrival.via ? { via: arrival.via } : {}),
    }
    answer.delivered = { at: new Date().toISOString() }
  } catch (error) {
    answer.bounced = {
      at: new Date().toISOString(),
      reason: (error instanceof Error ? error.message : String(error))
        .slice(0, 500),
    }
    if (!(error instanceof Blocked)) {
      await graph.apply([answer], KERNEL)
      throw error
    }
  }
  await graph.apply([answer], KERNEL)
}
