// An app's texts (T-138037), the way its mail goes (mail-host.ts, mail-arrivals.ts): a
// text is a row the app writes, `text{}` + `doc{body}` + `deliver{to}`, and
// @yaks/phone's `text_post` hands it to the texter here; a text that arrives
// at the app's number is a row it reads, written at the kernel's door with
// nobody on it.
//
// The app's number is its directory row's `phone{number}`, which an owner
// writes by putting a number the space bought on the app (numbers.ts
// `number_assign`). Until then an app in a paid space texts from the
// platform's shared pool of numbers (@yaks/phone/pool), and one in a free space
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
// Every text that leaves spends from the space's one budget (@yaks/billing/text-spend).
// One the budget cannot pay is `Undeliverable` in the budget's words, as a
// letter over the month's allowance is: the outcome on the text, no fault.
import { ledger } from './model-spend.ts'
import { appReads } from '@yaks/member/app-authority'
import { line } from '@yaks/query'
import { part } from '@yaks/effects/progress'
import { caught } from '@yaks/workerd/defects'
import { derivedEid } from '@yaks/graph'
import type { Bundle } from '@yaks/graph'
import type { Answer } from './apps.ts'
import {
  type Arrival,
  Blocked,
  confirmation,
  Denied,
  hasStopped,
  kept,
  type Keyword,
  keyword,
  replies,
  type Sender,
  type Text,
} from '@yaks/phone'
import { appStore, directoryOf, stamp } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { KERNEL, type Meta, metaOf } from '@yaks/store/meta'
import { countedTexts } from './meter.ts'
import { charged, costOf, unpaid } from '@yaks/billing/text-spend'
import { Undeliverable, Unsent } from '@yaks/host/senders'
import { paid as paidFor } from '@yaks/platform/plans'
import { pooled } from '@yaks/phone/pool'
import { writes } from '@yaks/member'

let DAY = 86_400_000

/** Why a text from an app of a free space without a number of its own did
 * not go. */
export let PILOT =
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

/**
 * The texter an app's store sends through: from the app's own number, as
 * the store last heard it from the directory (`number`, empty for none);
 * else, in a paid space, from a number in the platform's shared pool
 * (@yaks/phone/pool); else in its pilot from the platform's. Counted against the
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
    let { from, via } = await sentBy(text, number(), paidFor(at.tier), {
      pooled: (to) =>
        pooled(
          {
            pool: dir.pool,
            pairs: dir.pairs,
            pair: (pool_pair) =>
              stamp(env, {
                entities: [{ entity: { eid: '$pair' }, pool_pair }],
              }),
          },
          app() ?? '',
          to,
        ),
      agreed: async (to) => {
        let person = await dir.phoned(to)
        return person ? (await dir.texting(person))?.number : undefined
      },
    })
    let { lineFor } = await import('./operator-line.ts')
    let { phone, paid } = await lineFor(env, at, from ?? '', via)
    let asked = { to: text.to, text: text.text, ...(from ? { from } : {}) }
    return { at, from, phone, paid, asked }
  }
  // The line's texter, paid from the space's budget when the platform pays
  // for the line: a send held and charged, a late-found one charged.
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
      await countedTexts(env, at, costOf(asked.text)).catch((error) =>
        caught(error, { request: 'count keyword reply' })
      )
    }
    return {
      from,
      asked,
      count,
      phone: paid && !text.confirmation
        ? charged(ledger(env), at, phone)
        : phone,
    }
  }
  return {
    send: async (text) => {
      let { from, phone, asked, count } = await paying(text)
      let receipt = await phone.send(asked).catch((error) => {
        throw unpaid(error) ? new Undeliverable(error.message) : error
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

/**
 * `GET ./api/line`: the number the app texts from, as the directory gives
 * it, and the 10DLC campaign recorded beside it (operator-line.ts
 * `campaignOf`); null for either it has none of. Anyone who reads the app
 * may ask.
 *
 * `GET ./api/line?sent`: `{number, sent}`, every text the account holding that
 * number sent in the last 24 hours, each `{id, at}` as its provider lists it,
 * whichever program sent it; `sent` is null where no connected account holds
 * the number. Only someone who writes in the app may ask: it calls the
 * provider with the owner's key, and may take it ten seconds.
 */
export let lineAnswering = (
  lines: () => Promise<
    Pick<typeof import('./operator-line.ts'), 'accountFor' | 'campaignOf'>
  >,
): Answer =>
async ({ req, env, path, space, app, who, refuse, json }) => {
  if (path != '/line') return null
  if (req.method != 'GET') return json(405, 'method_not_allowed')
  if (!appReads(app.access, who)) return await refuse('not_a_reader')
  let number = app.phone || null
  let { accountFor, campaignOf } = await lines()
  if (new URL(req.url).searchParams.has('sent')) {
    if (!writes(who.role)) return await refuse()
    let account = number ? await accountFor(env, number, space) : null
    let since = (env.CLOCK?.now() ?? Date.now()) - DAY
    try {
      return Response.json({
        number,
        sent: await account?.sent(new Date(since).toISOString()) ?? null,
      })
    } catch (error) {
      // A slow provider, or a key it refuses, is no fault of ours.
      if (!(error instanceof Unsent || error instanceof Denied)) throw error
      return json(503, 'line_unavailable', error.message)
    }
  }
  return Response.json({
    number,
    campaign: number ? await campaignOf(env, number) : null,
  })
}

export let lineAnswer = lineAnswering(() => import('./operator-line.ts'))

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
  let stopped = await hasStopped((q) => graph.query(q, { trusted: true }), {
    from,
    except: arrival,
  })
  // A provider posts a text again until it is answered; the keyword's answer
  // goes once, with the first.
  let again = (await graph.query(
    line`.text.message_id=${arrival.id}&.text.from=${from}`,
    { trusted: true },
  )).length > 0
  let words = async () => {
    let { repliesOf } = await import('./operator-line.ts')
    let [registered, office] = await Promise.all([
      part(
        () => repliesOf(env, arrival.to),
        (error) => caught(error, { request: 'keyword replies' }),
      ),
      part(
        () => contactOf(graph),
        (error) => caught(error, { request: 'keyword contact' }),
      ),
    ])
    return replies(
      to.space.title || to.space.slug,
      registered.ok ? registered.value : {},
      office.ok ? office.value : '',
    )
  }
  let { bundles, signup } = await heard(
    arrival,
    { people: people.map((p) => p.entity.eid), stopped, again },
    answered ? words : null,
  )
  await graph.apply(bundles, KERNEL)
  if (!signup) return
  // A stranger, or anyone asking to join, is signing up (the Operator's form
  // sign-up), not writing to the office; the text is kept either way.
  let { signupArrived } = await import('./operator-signup.ts')
  await signupArrived(
    env,
    to.space,
    { ...arrival, via: arrival.via ?? '' },
    sender,
  )
}
