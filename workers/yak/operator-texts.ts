// Text messages between a space's Operator and the people who agreed to them:
// the number a person gave and the words they agreed to, on the person in the
// directory (@yaks/phone); the provider webhook door; and the campaign's
// replies (T-134538). The Operator answers by text as one of its channels
// (operator-channels.ts).
import { bodyOf } from '@yaks/blob'
import { type Bundle, type Comp } from '@yaks/graph'
import type { Handler } from '@yaks/effects'
import { waitForSender } from '@yaks/mail/delivery'
import { Undeliverable, Unsent } from '@yaks/host/senders'
import { spaceOf } from '@yaks/platform/operator-root'
import {
  type Arrival,
  Blocked,
  consentEid,
  consentRemoved,
  echo,
  keyword,
  owed,
  sending,
  type Text,
  thread,
} from '@yaks/phone'
import { named } from '@yaks/session/turn'
import { mobile } from '@yaks/phone/mobile'
import { writes } from '@yaks/member'
import { type Ctx } from './tool.ts'
import { refuse } from '@yaks/tools/arguments'
import type { Tool } from '@yaks/session'
import type { Env } from './env.ts'
import { type Directory, directoryOf } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { OperatorStore } from '@yaks/platform/operator-store'
import {
  ended,
  introduced,
  SEEN,
  textOutbox,
  unread,
} from '@yaks/platform/operator-sent'
import { caught, defect } from '@yaks/workerd/defects'
import { drawn, mint } from './signin.ts'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import { derivedEid } from '@yaks/graph/identity'
import { onceLink, relink } from './link.ts'
import { apex } from '@yaks/platform/host'
import { APPROVE } from '@yaks/platform/routes'
import { referredBy } from '@yaks/platform/referral-link'
import { countedTexts } from './meter.ts'
import { charged, costOf, unpaid } from './text-spend.ts'
import { wholeLine } from './text-whole.ts'

export { CONSENT } from '@yaks/platform/consent'
import { CONSENT } from '@yaks/platform/consent'

/** The campaign's words (T-134538): the text sent when someone agrees on the
 * Operator page, and the answers to START, STOP and HELP. */
export let REPLIES = {
  welcome:
    "yaks.app: Welcome! Text your Operator at this number anytime. You'll get its answers and its alerts about your space; message frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help. Terms: https://yaks.app/terms",
  start:
    "yaks.app: You're subscribed to texts with your Operator: its answers and its alerts about your space. Message frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help.",
  stop:
    'yaks.app: You are unsubscribed and will get no more texts. Reply START to subscribe again.',
  help:
    'yaks.app: Text your Operator at this number. For help, email hello@yaks.app. Msg & data rates may apply. Reply STOP to opt out.',
}

/** What the Operator's first answer to a text that signed someone up says
 * after its sign-off, so the brand (in the sign-off), STOP and HELP are in
 * the first text they get. */
export let DISCLOSURE =
  'Msg & data rates may apply. Reply STOP to opt out, HELP for help.'

/** The number a person is texted at, the words and moment they agreed, and
 * the space whose Operator texts them. */
export type Texting = {
  number: string
  consent: string
  at: string
  space?: string
}

/**
 * The directory rows that agree to texts at `number` from the Operator of
 * `space`: the person's `phone{number}` and their `sms_consent`. A number
 * that is empty or not a US mobile is refused; only `stopping` stops texts.
 *
 * ```ts
 * import { equal, throws } from '@yaks/testing'
 * import { texts } from './operator-texts.ts'
 * let [phone] = texts('ana', '(269) 555-0142', true, '2026-11-04T00:00:00Z')
 * equal(phone, { entity: { eid: 'ana' }, phone: { number: '+12695550142' } })
 * throws(() => texts('ana', '555-0142', true))
 * throws(() => texts('ana', '', true))
 * throws(() => texts('ana', '269-555-0142', false))
 * ```
 */
export let texts = (
  person: string,
  number: string,
  agreed: boolean,
  at = new Date().toISOString(),
  space?: string,
): Bundle[] => {
  let e164 = mobile(number)
  if (!e164) {
    throw refuse(
      'arguments',
      'Enter a US mobile number with its area code, like 269-555-0142.',
    )
  }
  if (!agreed) {
    throw refuse(
      'arguments',
      'Tick the box to agree to texts.',
    )
  }
  return [
    { entity: { eid: person }, phone: { number: e164 } },
    {
      entity: { eid: consentEid(person) },
      sms_consent: {
        person,
        consent: CONSENT,
        at,
        ...(space ? { space } : {}),
      },
    },
  ]
}

/** The directory row that stops texts to `person`, who keeps their number. */
export let stopping = consentRemoved

import { phoneAt, phoneNamed, phoneOf, platformAt } from './phones.ts'

let signed = (
  env: Env,
  number: string,
  text: string,
  coded: (secret: string, at: string) => Promise<string | null>,
) => {
  let at = mobile(number), secret = env.SESSION_SECRET
  if (!at || !secret) return Promise.resolve(text)
  let code: Promise<string | null> | undefined
  return relink(text, env, async (back) => {
    // A link to approve an act is its own credential, worth that act alone.
    // Public referral links stay usable when the recipient forwards them.
    let url = new URL(back)
    if (
      url.pathname == APPROVE || url.hostname == apex(env) && referredBy(url)
    ) return null
    let once = await (code ??= coded(secret, at))
    return once && onceLink(secret, { email: at, code: once, back }, apex(env))
  })
}

/**
 * The Operator's words to the person wearing `number`, each link to our zone
 * in them said as a one-click sign-in landing where it pointed (link.ts
 * `Once`), so someone who has only ever texted opens their Operator page, or
 * an app it built, already signed in. The links share one code, minted for
 * the number as a code the sign-in card texts would be (signin.ts `mint`):
 * single use, ten minutes long, and signing in no one but whoever wears the
 * number. Past the number's codes for the hour the words go as written, and
 * the page asks for a code as it would anyway.
 */
export let signingIn = (env: Env, number: string, text: string) =>
  signed(env, number, text, (secret, at) => mint(meta(env), secret, at))

/** `text` as long as `signingIn` will send it, asking for no code: each link
 * sealed over one that is never kept. */
export let unminted = (env: Env, number: string, text: string) =>
  signed(env, number, text, () => Promise.resolve(drawn().code))

/** Send a platform text that nothing waits on: a carrier's block is
 * expected until the campaign is approved, a phone still waiting for its
 * credentials (staging holds no Telnyx keys) texts nobody, and anything else
 * is reported. */
export let tell = async (env: Env, text: Text, why: string, via?: string) => {
  try {
    let phone = await phoneOf(env, via ? { via } : undefined)
    if (phone.waiting?.()) return
    await phone.send(text)
  } catch (error) {
    if (!(error instanceof Blocked)) caught(error, { request: why })
  }
}

// The way back to whoever sent `arrival`: from the number or the RCS agent
// it reached.
let back = (arrival: Arrival) =>
  arrival.rcs ? { agent: arrival.to } : { from: arrival.to }

// The space whose Operator a text goes to: the one they agreed on, else one
// they write in, their own first.
export let spaceFor = async (
  env: Env,
  person: string,
  agreed?: string,
) => {
  let dir = directoryOf(env.STORE)
  let chosen = agreed ? await dir.at(agreed) : null
  if (chosen && !chosen.trashed) return chosen
  let seats = (await dir.seats(person)).filter((s) =>
    writes(s.role) && !s.space.trashed
  )
  return (seats.find((s) => s.own) ?? seats[0])?.space ?? null
}

/**
 * The person wearing `number`, minted wearing it when nobody does: someone
 * answering a text an Operator sent for a person (operator-line.ts
 * `lineArrived`), talked with in their own conversation with only their
 * permissions (D-151808). They agreed to no texts from yaks.app and are given
 * no space; texting the platform's number signs them up as it would anyone
 * (`arrived`).
 */
export let phonedIn = async (env: Env, number: string) => {
  let known = await directoryOf(env.STORE).phoned(number)
  if (known) return known
  let person = derivedEid('phoned|' + number)
  await meta(env).apply([
    { entity: { eid: person }, person: {}, phone: { number } },
  ], KERNEL)
  return person
}

// A missing picture never takes the words or the other pictures with it. A
// picture's type is its provider's word, else the file's own (voip.ms names
// none).
export let pictures = async (env: Env, space: Space, arrival: Arrival) => {
  let { keepFile } = await import('./operator-channels.ts')
  let files = [], missing = []
  let named = (i: number, type: string) =>
    `text-${i + 1}.${type.split(';')[0].split('/')[1] || 'bin'}`
  for (let [i, m] of arrival.media.entries()) {
    let name = named(i, m.type)
    try {
      let got = await fetch(m.url)
      if (!got.ok) throw new Error(`Text media answered ${got.status}`)
      let type = m.type || got.headers.get('content-type')?.split(';')[0] ||
        'application/octet-stream'
      name = named(i, type)
      files.push(await keepFile(env, space, name, type, bodyOf(got)))
    } catch (error) {
      defect(error, {
        request: 'operator-texts.pictures',
        space: space.eid,
        file: name,
      })
      let reason = error instanceof Error ? error.message : String(error)
      missing.push(`Attachment ${name} did not come through: ${reason}`)
    }
  }
  return { files, say: [arrival.text, ...missing].filter(Boolean).join('\n\n') }
}

// A stranger's text to the platform's number (D-136811) is the whole of
// signing up, once `TEXT_SIGNUP` is `on`: off until the toll-free
// verification covers it (T-138775), since texting outside what a number was
// verified for is what gets it suspended. So only the number the platform
// sends from (`PHONE_SENDER`) signs anyone up, not one it is retiring that
// still hears replies. The words they sent are their consent to be texted
// back, and they are a person wearing the number with their own space
// (identity.ts `textedIn`). A number that is no US mobile, an RCS sender and
// a text with no words sign nobody up.
let signedUp = async (env: Env, arrival: Arrival, person?: string) => {
  let number = mobile(arrival.from)
  if (env.TEXT_SIGNUP != 'on' || arrival.rcs || !number) return null
  if (!arrival.text.trim()) return null
  if (arrival.to != await (await phoneOf(env)).from()) return null
  // A number yaks.app holds is a space's or an app's line, never a person:
  // what it sends the platform is an answer to the platform's own text.
  if (await directoryOf(env.STORE).heldLine(number)) return null
  let { textedIn } = await import('./identity.ts')
  return (await textedIn(env, number, arrival.text.trim(), arrival.at, person))
    .person
}

/**
 * A text that arrived. One at an app's own number is that app's
 * (app-texts.ts), and one at a number in the shared pool is the app that
 * number texts its sender for (text-pool.ts). At the platform's: STOP takes back the sender's consent,
 * START gives it again, and both and HELP are answered in the campaign's
 * words; anything else from a person who agreed to texts is a request to
 * their space's Operator, which answers by text. A text from a number
 * nobody with a space wears signs its sender up when that is switched on
 * (`signedUp`), and is not read otherwise. Neither is a text a number sent
 * itself (@yaks/phone `echo`), which an answer would only repeat, nor one
 * the platform's own number sent to a number yaks.app holds (a sign-in code,
 * an alert): an app keeps it, and nothing answers it, since the answer would
 * go back to the platform's number and sign the line up as a person.
 */
export let arrived = async (
  env: Env,
  arrival: Arrival & { via: string },
) => {
  if (echo(arrival)) return
  let dir = directoryOf(env.STORE)
  let held = arrival.rcs ? null : await dir.heldLine(arrival.to)
  if (held && (held.line.trashed || held.space.trashed)) return
  let platform = !arrival.rcs && await platformAt(env, arrival.from)
  if (held?.line.pool) {
    if (platform) return
    let { poolArrived } = await import('./text-pool.ts')
    return await poolArrived(env, arrival)
  }
  let line = arrival.rcs ? null : await dir.lined(arrival.to)
  if (line) {
    let { appArrived } = await import('./app-texts.ts')
    return await appArrived(env, line, arrival, undefined, !platform)
  }
  if (platform) return
  let own = await dir.textSpace(arrival.to)
  if (own) {
    let { spaceArrived } = await import('./operator-signup.ts')
    let { many } = await import('@yaks/platform/numbers')
    return await spaceArrived(env, own, arrival, undefined, {
      personal: !!held && !many(held.line),
    })
  }
  // An unassigned or returned number is not the platform's inbox; one it is
  // retiring still is.
  if (!arrival.rcs && !await platformAt(env, arrival.to)) return
  let person: string | null = await dir.phoned(arrival.from)
  let word = keyword(arrival.text)
  let as = (person: string) => ({ 'x-yak-person': person })
  let reply = (text: string) =>
    tell(
      env,
      { to: arrival.from, text, ...back(arrival) },
      `text ${word}`,
      arrival.via,
    )
  if (word == 'stop') {
    if (person) {
      await dir.apply({ entities: stopping(person) }, as(person))
    }
    return reply(REPLIES.stop)
  }
  if (word == 'help') return reply(REPLIES.help)
  let texting = person ? await dir.texting(person) : null
  if (word == 'start') {
    if (person && !texting) {
      await dir.apply({
        entities: [{
          entity: { eid: consentEid(person) },
          sms_consent: { person, consent: arrival.text.trim(), at: arrival.at },
        }],
      }, as(person))
    }
    return reply(REPLIES.start)
  }
  // Someone who only ever answered a text an Operator sent for a person
  // wears the number with no space and no consent (`phonedIn`), and signs up
  // as a stranger would. A person who said STOP keeps their space and is not
  // signed up again.
  if (!texting && !(person && (await dir.seats(person)).length)) {
    let signed = await signedUp(env, arrival, person ?? undefined)
    if (signed) texting = await dir.texting(person = signed)
  }
  if (!person || !texting) return
  if (!arrival.text.trim() && !arrival.media.length) return
  let space = await spaceFor(env, person, texting.space)
  if (!space) return
  // The text that signed them up is the one their consent is in, however
  // often it is posted.
  let signup = Date.parse(texting.at) == Date.parse(arrival.at) &&
    texting.consent == arrival.text.trim()
  await textedOperator(env, space, person, arrival, { signup })
}

/**
 * `arrival`, a request to `space`'s Operator in `person`'s own conversation,
 * answered by text from the number or RCS agent it reached. Counted once it
 * is the Operator's, and only the first time a provider posts it.
 *
 * Said in a group text, it goes instead to the group's conversation: the one
 * conversation of a guest who stands for the group's thread (@yaks/phone
 * `thread`), so the Operator follows everything said there, and a turn
 * there has only what the space lets anyone do, whoever in it is a member.
 * The words are kept as `person`'s, said whether they name the Operator, and
 * answered to everyone in the group (@yaks/session/turn).
 *
 * A `guest`'s, someone who does not write in the space (a viewer, a
 * stranger), are a `texted` request in their own conversation, with only
 * their permissions: the space's guest helper answers them (operator.ts
 * `outside`). The kernel brings those and a group's (`/operator/guest`),
 * since neither speaker holds a writer's seat to ask with.
 */
export let textedOperator = async (
  env: Env,
  space: Space,
  person: string,
  arrival: Arrival & { via: string },
  { signup = false, guest = false } = {},
) => {
  let { requestId } = await import('./operator-channels.ts')
  let { builderOf, SPACE } = await import('./build-door.ts')
  let { files, say } = await pictures(env, space, arrival)
  let group = !arrival.rcs && arrival.group?.length ? arrival.group : null
  let room = group
    ? await (await import('./chat.ts')).guestOf(
      env,
      'text',
      thread(arrival).join(','),
    )
    : null
  let kernel = !!room || guest
  let response = await builderOf(env, space.eid)(() =>
    new Request(`https://builder/operator/${kernel ? 'guest' : 'receive'}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yak-person': room ?? person,
        ...kernel ? { 'x-yak-kernel': '1' } : {},
        [SPACE]: space.eid,
      },
      body: JSON.stringify({
        say,
        request: {
          channel: group
            ? 'group'
            : arrival.rcs
            ? 'rcs'
            : guest
            ? 'texted'
            : 'text',
          address: arrival.from,
          reply_to: arrival.to,
          via: arrival.via,
          files,
          ...(group
            ? {
              group,
              writer: person,
              addressed: named(say, [space.operator, 'operator']),
            }
            : {}),
          ...(signup && !group ? { signup: true } : {}),
        },
        options: {
          id: requestId(space.eid, `${arrival.via}:${arrival.id}`),
        },
      }),
    })
  )
  if (!response.ok) {
    throw new Error('Operator text intake failed: ' + await response.text())
  }
  await response.body?.cancel()
  if (response.status == 202) {
    await countedTexts(env, space, costOf(arrival.text))
  }
  // They were on their phone just now (whereabouts.ts).
  let { present } = await import('./whereabouts.ts')
  await present(env, { person, channel: 'text', state: 'used' }).catch((e) =>
    caught(e, { request: 'text whereabouts' })
  )
}

/**
 * `POST /<via>/webhook`: the event of the provider lent as `via`
 * (phones.ts), authenticated by its verification scheme. A missing or stale signature is refused quietly; one that is
 * complete and does not match, which is what a wrong key looks like, is
 * refused and reported. A text that failed to arrive is reported unless a
 * carrier blocked it, which is expected until the campaign is approved.
 */
export let textDoor = async (
  req: Request,
  env: Env,
  via: string,
): Promise<Response> => {
  if (req.method != 'POST') return new Response(null, { status: 405 })
  let said = await (await phoneNamed(env, via))?.hear(req)
  if (!said) {
    return new Response('Operator texts are unavailable.', { status: 404 })
  }
  if ('refused' in said) {
    let message = said.refused
    if (said.ours) {
      defect(new Error(message), { request: `POST /${via}/webhook` })
    }
    return Response.json({ error: { code: 'bad_signature', message } }, {
      status: 400,
    })
  }
  let { arrival, outcome, ring } = said.heard
  if (ring) {
    let { rang } = await import('./operator-calls.ts')
    await rang(env, via, ring)
  }
  if (outcome?.failed && !outcome.failed.blocked) {
    caught(new Error(`A text did not arrive: ${outcome.failed.reason}`), {
      request: `${via} outcome`,
    })
  }
  if (arrival) await arrived(env, { ...arrival, via })
  return Response.json({})
}

/**
 * The Operator's `text_send`: a text to the person it works for, at the
 * number they agreed to on the Operator page, signed with its name. Their
 * reply comes back to the Operator of the space they agreed on.
 */
export let textSend = (
  env: Env,
  ctx: Ctx,
  space: Space,
  store: OperatorStore,
): Tool => ({
  name: 'text_send',
  title: 'Send a text',
  step: {
    doing: 'Texting %{person}…',
    done: 'Queued text for %{person}',
    icon: 'send',
  },
  description:
    'Send a text message to the person you are working for, at the mobile number they agreed to be texted at. Use it when they asked to be texted; to tell them something away from the page, use notification_send, which reaches them the way they chose. Keep it short; your first text to them is signed with your name, and later ones go unsigned, so never sign it yourself. Their reply reaches you as a new request. If they give a new mobile number, use contact_add first to show the inline consent form. Refused until they agree. A queued text is saved. Only a delivery receipt means it went out. Use text_status to check or unsend.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'What to say.' },
      seen: SEEN,
    },
    required: ['text'],
  },
  recover: (_, context) =>
    textOutbox(store.g, ctx.person, 'text_send', context).recover(),
  run: async (args, context) => {
    let outbox = textOutbox(store.g, ctx.person, 'text_send', context)
    let saved = await outbox.recover()
    if (saved) return saved
    let text = String(args.text ?? '').trim()
    if (!text) throw refuse('arguments', 'Say what to text.')
    let texting = await ctx.dir.texting(ctx.person)
    if (!texting) {
      throw refuse(
        'missing',
        'This person has not agreed to texts. Use contact_add with the mobile number they gave to show the inline consent form.',
      )
    }
    let me = await ctx.dir.known(ctx.person)
    let held = await unread(
      store,
      [texting.number, me?.email ?? ''],
      args.seen,
      `to ${texting.number}\n\n${text}`,
    )
    if (held) return held
    let { textSigned } = await import('./operator-channels.ts')
    let body = ended(
      text,
      !await introduced(store.g, texting.number) && textSigned(space),
    )
    let phone = await phoneAt(env, space.sender)
    return await outbox.queue(
      body,
      texting.number,
      undefined,
      phone?.cuts?.({
        to: texting.number,
        text: await unminted(env, texting.number, body),
      }),
    )
  },
})

/** The Operator's text queue uses the directory's current consent. A change
 * of number never redirects a queued text to a new recipient. */
export let operatorTexts =
  (env: Env, store: OperatorStore, directory: () => Directory): Handler =>
  async (event, tx, write, attempt) => {
    let [row] = await tx.get([event.entity.eid])
    let ask = row?.deliver as Comp | undefined
    if (
      !ask || (!owed(row) && !(ask.unsure && !row.bounced && !row.delivered))
    ) return
    let dir = directory()
    let eid = await spaceOf(store)
    let space = eid && await dir.at(eid)
    if (!space) throw new Error('Operator text has no space')
    let own = row.operator_text as Comp | undefined
    let provider = own
      ? await (await import('./operator-line.ts')).outboundPhone(
        env,
        store,
        space,
        dir,
        row,
      )
      : await phoneAt(env, space.sender)
    let reason = provider?.waiting?.()
    if (!provider || reason) {
      let waiting = reason || 'Waiting for a configured phone'
      if (ask.unsure && attempt?.defer) {
        return await attempt.defer(60_000, waiting)
      }
      return await waitForSender(write, row, waiting, attempt)
    }
    let more = wholeLine(env, space, event.entity.eid)
    if (own) {
      let { from, to } = row.text as { from: string; to: string }
      let { textStopped } = await import('./operator-signup.ts')
      return await sending({
        agreed: async () =>
          await textStopped(store.g, { from: to, to: from }) ? undefined : to,
        sender: {
          ...provider,
          send: (message) => provider.send({ ...message, more }),
        },
      })(event, tx, write, attempt)
    }
    let phone = charged(env, space, provider, String(ask.to))
    return await sending({
      agreed: async (person) => (await dir.texting(person))?.number,
      sender: {
        ...phone,
        send: async (message) => {
          // A sign-in link is short lived and private to the phone. Keep
          // only the original URL in the queued message and its history.
          let text = await signingIn(env, message.to, message.text).catch(
            (error) => {
              caught(error, { request: 'prepare text sign-in link' })
              throw new Unsent('Waiting for sign-in links')
            },
          )
          return phone.send({ ...message, text, more }).catch((error) => {
            throw unpaid(error) ? new Undeliverable(error.message) : error
          })
        },
      },
    })(event, tx, write, attempt)
  }

/** A text from `space`'s Operator to `person` at `number`, a number they
 * agreed to: signed with its name when it is the first text there, its links
 * signing them in, paid from the space's budget, and kept in its store as a `text`, so the next message to
 * them is written knowing it (@yaks/mail/sent). */
export let textPerson = async (
  env: Env,
  space: Space,
  number: string,
  text: string,
  person: string | undefined,
  store: OperatorStore,
) => {
  let { textSigned } = await import('./operator-channels.ts')
  let phone = charged(env, space, await phoneOf(env, space.sender), person)
  let eid = crypto.randomUUID()
  let receipt = await phone.send({
    to: number,
    more: wholeLine(env, space, eid),
    text: ended(
      await signingIn(env, number, text),
      !await introduced(store.g, number) && textSigned(space),
    ),
  })
  let at = new Date().toISOString()
  await store.g.apply([{
    entity: { eid },
    doc: { body: text },
    delivered: { at },
    text: {
      to: number,
      at,
      ...receipt.from ? { from: receipt.from } : {},
      ...receipt.via ? { via: receipt.via } : {},
      ...receipt.id ? { message_id: receipt.id } : {},
      ...receipt.sent != null ? { cut: true } : {},
    },
  }], { trusted: true })
  return receipt
}
