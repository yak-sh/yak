// A text that arrives at a host: whose it is, by the number it reached and who
// sent it, and how it becomes a request to a space's Operator. What the
// Operator sends is ./operator-texts.ts's.
import { costOf } from '@yaks/billing/text-spend'
import { bodyOf, type Put } from '@yaks/blob'
import { derivedEid } from '@yaks/graph/identity'
import { writes } from '@yaks/member'
import { call, CallFailed } from '@yaks/outside'
import {
  type Arrival,
  Blocked,
  consentEid,
  consentRemoved,
  echo,
  type Keyword,
  keyword,
  quiet,
  type Ring,
  type Text,
  thread,
  type Transport,
} from '@yaks/phone'
import { mobile } from '@yaks/phone/mobile'
import { sendPlatformText } from '@yaks/identity/sent-text'
import type { Phone } from '@yaks/phone/plugin'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { named } from '@yaks/session/turn'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { caught, defect, observer } from '@yaks/workerd/defects'
import { requestId } from './operator-letters.ts'
import type { KernelAsk } from './operator-seat.ts'
import { REPLIES } from './operator-text-words.ts'

type Came = Arrival & { via: string }
type File = { name: string; mime: string; key: string; size?: number }

/** What a host lends the texts that arrive. */
export type ArrivalsHost<E> = {
  directory: (env: E) => Directory
  meta: (env: E) => Meta
  phoneOf: (env: E, chosen?: Transport) => Promise<Phone>
  phoneNamed: (env: E, via: string) => Promise<Phone | undefined>
  /** whether a number is the host's own */
  platformAt: (env: E, number: string) => Promise<boolean>
  /** whether a stranger's text signs them up */
  signup: (env: E) => boolean
  /** sign up whoever texted from a number */
  textedIn: (
    env: E,
    number: string,
    consent: string,
    at: string,
    person?: string,
  ) => Promise<{ person: string }>
  /** the word to a space's Operator */
  ask: (env: E, space: string) => KernelAsk
  /** keep a picture beside the Operator's conversation */
  keepFile: (
    env: E,
    space: Space,
    name: string,
    type: string,
    sent: Put,
  ) => Promise<File>
  /** who stands for a group text's thread */
  guestOf: (env: E, thread: string) => Promise<string>
  /** keep a text to an app's number in that app */
  app: (
    env: E,
    at: { space: Space; app: App },
    arrival: Came,
    sender?: string,
    answered?: boolean,
  ) => Promise<unknown>
  /** bring a text to a space's own number where it goes */
  space: (
    env: E,
    space: Space,
    arrival: Came,
    sender?: string,
    options?: { personal?: boolean },
  ) => Promise<unknown>
  /** keep a line's opt-out, answering whether it stands */
  control: (
    env: E,
    space: Space,
    arrival: Came,
    person?: string,
  ) => Promise<{ stopped: boolean }>
  /** a carrier keyword's required answer */
  controlReply: (
    env: E,
    space: Space,
    arrival: Came,
    word: Keyword,
  ) => Promise<unknown>
  /** count a text's cost on the space's month */
  counted: (env: E, space: Space, cost: number) => Promise<unknown>
  /** the person was on their phone just now */
  present: (env: E, person: string) => Promise<unknown>
  /** a call rang on a provider's webhook */
  rang: (env: E, via: string, ring: Ring) => Promise<unknown>
}

/** The texts that arrive at a host. */
export type TextArrivals<E> = {
  tell: (env: E, text: Text, why: string, via?: string) => Promise<void>
  spaceFor: (env: E, person: string, agreed?: string) => Promise<Space | null>
  phonedIn: (env: E, number: string) => Promise<string>
  arrived: (env: E, arrival: Came) => Promise<unknown>
  textedOperator: (
    env: E,
    space: Space,
    person: string,
    arrival: Came,
    options?: { signup?: boolean; guest?: boolean },
  ) => Promise<void>
  textDoor: (req: Request, env: E, via: string) => Promise<Response>
  lineArrived: (
    env: E,
    spaces: Space[],
    arrival: Came,
    person: string,
  ) => Promise<{ space: Space; fresh: boolean } | null>
}

/** Take texts in over what a host lends. */
export let textArrivals = <E>(host: ArrivalsHost<E>): TextArrivals<E> => {
  /** Send a platform text that nothing waits on: a carrier's block is
   * expected until the campaign is approved, a phone still waiting for its
   * credentials (staging holds no Telnyx keys) texts nobody, and anything else
   * is reported. */
  let tell = async (env: E, text: Text, why: string, via?: string) => {
    try {
      let phone = await host.phoneOf(env, via ? { via } : undefined)
      if (phone.waiting?.()) return
      await sendPlatformText(host.meta(env), (text) => phone.send(text), text)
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
  let spaceFor = async (
    env: E,
    person: string,
    agreed?: string,
  ) => {
    let dir = host.directory(env)
    let chosen = agreed ? await dir.at(agreed) : null
    if (chosen && !chosen.trashed) return chosen
    let seats = (await dir.seats(person)).filter((s) =>
      writes(s.role) && !s.space.trashed
    )
    return (seats.find((s) => s.own) ?? seats[0])?.space ?? null
  }

  /**
   * The person wearing `number`, minted wearing it when nobody does: someone
   * answering a text an Operator sent for a person (./operator-line.ts
   * `lineArrived`), talked with in their own conversation with only their
   * permissions (D-151808). They agreed to no texts from yaks.app and are given
   * no space; texting the platform's number signs them up as it would anyone
   * (`arrived`).
   */
  let phonedIn = async (env: E, number: string) => {
    let known = await host.directory(env).phoned(number)
    if (known) return known
    let person = derivedEid('phoned|' + number)
    await host.meta(env).apply([
      { entity: { eid: person }, person: {}, phone: { number } },
    ], KERNEL)
    return person
  }

  // A missing picture never takes the words or the other pictures with it. A
  // picture's type is its provider's word, else the file's own (voip.ms names
  // none).
  let pictures = async (env: E, space: Space, arrival: Arrival) => {
    let files = [], missing = []
    let named = (i: number, type: string) =>
      `text-${i + 1}.${type.split(';')[0].split('/')[1] || 'bin'}`
    for (let [i, m] of arrival.media.entries()) {
      let name = named(i, m.type)
      try {
        let got = await call(
          {
            service: 'text media',
            name: 'picture',
            replay: { kind: 'read' },
            attempts: 2,
            transient: () => true,
          },
          async (signal) => {
            let got = await fetch(m.url, { signal })
            if (!quiet(got.status)) return got
            await got.body?.cancel()
            throw new Error(`Text media answered ${got.status}`)
          },
          { observe: observer() },
        )
        if (!got.ok) throw new Error(`Text media answered ${got.status}`)
        let type = m.type || got.headers.get('content-type')?.split(';')[0] ||
          'application/octet-stream'
        name = named(i, type)
        files.push(await host.keepFile(env, space, name, type, bodyOf(got)))
      } catch (error) {
        defect(error, {
          request: 'operator-texts.pictures',
          space: space.eid,
          file: name,
        })
        let why = error instanceof CallFailed ? error.raw : error
        let reason = why instanceof Error ? why.message : String(why)
        missing.push(`Attachment ${name} did not come through: ${reason}`)
      }
    }
    return {
      files,
      say: [arrival.text, ...missing].filter(Boolean).join('\n\n'),
    }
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
  let signedUp = async (env: E, arrival: Arrival, person?: string) => {
    let number = mobile(arrival.from)
    if (!host.signup(env) || arrival.rcs || !number) return null
    if (!arrival.text.trim()) return null
    if (arrival.to != await (await host.phoneOf(env)).from()) return null
    // A number yaks.app holds is a space's or an app's line, never a person:
    // what it sends the platform is an answer to the platform's own text.
    if (await host.directory(env).heldLine(number)) return null
    return (await host.textedIn(
      env,
      number,
      arrival.text.trim(),
      arrival.at,
      person,
    ))
      .person
  }

  /**
   * A text that arrived. One at an app's own number is that app's
   * (@yaks/phone/app-texts), and one at a number in the shared pool is the app that
   * number texts its sender for (@yaks/phone/pool). At the platform's: STOP takes
   * back the sender's consent, START (or YES, from someone whose consent is
   * gone) gives it again, and both and HELP are answered in the campaign's
   * words; anything else from a person who agreed to texts is a request to
   * their space's Operator, which answers by text. A text from a number
   * nobody with a space wears signs its sender up when that is switched on
   * (`signedUp`), and is not read otherwise. Neither is a text a number sent
   * itself (@yaks/phone `echo`), which an answer would only repeat, nor one
   * the platform's own number sent to a number yaks.app holds (a sign-in code,
   * an alert): an app keeps it, and nothing answers it, since the answer would
   * go back to the platform's number and sign the line up as a person.
   */
  let arrived = async (
    env: E,
    arrival: Arrival & { via: string },
  ) => {
    if (echo(arrival)) return
    let dir = host.directory(env)
    let held = arrival.rcs ? null : await dir.heldLine(arrival.to)
    if (held && (held.line.trashed || held.space.trashed)) return
    let platform = !arrival.rcs && await host.platformAt(env, arrival.from)
    if (held?.line.pool) {
      if (platform) return
      let { pairedApp } = await import('@yaks/phone/pool')
      let app = await pairedApp(dir, arrival)
      let at = app ? await dir.appAt(app) : null
      if (!at) return
      return await host.app(env, at, arrival)
    }
    let line = arrival.rcs ? null : await dir.lined(arrival.to)
    if (line) {
      return await host.app(env, line, arrival, undefined, !platform)
    }
    if (platform) return
    let own = await dir.textSpace(arrival.to)
    if (own) {
      let { many } = await import('@yaks/phone/resale')
      return await host.space(env, own, arrival, undefined, {
        personal: !!held && !many(held.line),
      })
    }
    // An unassigned or returned number is not the platform's inbox; one it is
    // retiring still is.
    if (!arrival.rcs && !await host.platformAt(env, arrival.to)) return
    let person: string | null = await dir.phoned(arrival.from)
    let texting = person ? await dir.texting(person) : null
    // Whether their consent is in this very text, however often it is posted.
    let agreeing = () =>
      !!texting && texting.consent == arrival.text.trim() &&
      Date.parse(texting.at) == Date.parse(arrival.at)
    // Someone with a space and no consent said STOP, or never agreed: a YES
    // opts them in, and they keep their space rather than sign up anew. Someone
    // who only ever answered a text an Operator sent for a person wears the
    // number with neither (`phonedIn`), and signs up as a stranger would.
    let stopped = !!person && !texting && (await dir.seats(person)).length > 0
    let word = keyword(arrival.text, stopped || agreeing())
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
        await dir.apply({ entities: consentRemoved(person) }, as(person))
      }
      return reply(REPLIES.stop)
    }
    if (word == 'help') return reply(REPLIES.help)
    if (word == 'start') {
      if (person && !texting) {
        await dir.apply({
          entities: [{
            entity: { eid: consentEid(person) },
            sms_consent: {
              person,
              consent: arrival.text.trim(),
              at: arrival.at,
            },
          }],
        }, as(person))
      }
      return reply(REPLIES.start)
    }
    if (!texting && !stopped) {
      let signed = await signedUp(env, arrival, person ?? undefined)
      if (signed) texting = await dir.texting(person = signed)
    }
    if (!person || !texting) return
    if (!arrival.text.trim() && !arrival.media.length) return
    let space = await spaceFor(env, person, texting.space)
    if (!space) return
    // The text that signed them up is the one their consent is in.
    await textedOperator(env, space, person, arrival, { signup: agreeing() })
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
   * their permissions: the space's guest helper answers them (@yaks/operator/operator-runtime
   * `outside`). The kernel brings those and a group's (`/operator/guest`),
   * since neither speaker holds a writer's seat to ask with.
   */
  let textedOperator = async (
    env: E,
    space: Space,
    person: string,
    arrival: Arrival & { via: string },
    { signup = false, guest = false } = {},
  ) => {
    let { files, say } = await pictures(env, space, arrival)
    let group = !arrival.rcs && arrival.group?.length ? arrival.group : null
    let room = group
      ? await host.guestOf(
        env,
        thread(arrival).join(','),
      )
      : null
    let kernel = !!room || guest
    let response = await host.ask(env, space.eid)(
      `/operator/${kernel ? 'guest' : 'receive'}`,
      {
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
      },
      { 'x-yak-person': room ?? person },
    )
    if (!response.ok) {
      throw new Error('Operator text intake failed: ' + await response.text())
    }
    await response.body?.cancel()
    if (response.status == 202) {
      await host.counted(env, space, costOf(arrival.text))
    }
    // They were on their phone just now (whereabouts.ts).
    await host.present(env, person).catch((e) =>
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
  let textDoor = async (
    req: Request,
    env: E,
    via: string,
  ): Promise<Response> => {
    if (req.method != 'POST') return new Response(null, { status: 405 })
    let phone = await host.phoneNamed(env, via)
    let said = await phone?.hear(req)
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
    let { arrival, outcome, ring, greeting } = said.heard
    if (greeting) {
      let caller = phone?.caller?.()
      await (greeting.words == null
        ? caller?.hangup(greeting.id)
        : caller?.say(greeting.id, greeting.words))
    }
    if (ring) {
      await host.rang(env, via, ring)
    }
    if (outcome?.failed && !outcome.failed.blocked) {
      caught(new Error(`A text did not arrive: ${outcome.failed.reason}`), {
        request: `${via} outcome`,
      })
    }
    if (arrival) await arrived(env, { ...arrival, via })
    return Response.json({})
  }

  /** A customer-line reply enters its scoped sender's conversation in the
   * space whose Operator texted them. The callback supplies an unverified
   * sender, never a platform person found by the claimed phone. */
  let lineArrived = async (
    env: E,
    spaces: Space[],
    arrival: Arrival & { via: string },
    person: string,
  ) => {
    let texted = { from: arrival.from, to: arrival.to }
    let asked = (space: Space, path: string, body: unknown, person = '') =>
      host.ask(env, space.eid)(
        path,
        body,
        person ? { 'x-yak-person': person } : {},
      )
    for (let space of spaces.filter((s) => !s.trashed)) {
      let found = await asked(space, '/operator/letter', { texted })
      await found.body?.cancel()
      if (found.status == 404) continue
      if (!found.ok) throw new Error(`Operator text lookup: ${found.status}`)
      let { stopped } = await host.control(env, space, arrival, person)
      let word = keyword(arrival.text, false)
      if (word) {
        await host.controlReply(env, space, arrival, word)
        return { space, fresh: false }
      }
      if (stopped) return { space, fresh: false }
      let { files, say } = await pictures(env, space, arrival)
      let response = await asked(space, '/operator/replied', {
        say,
        request: {
          channel: 'texted',
          address: arrival.from,
          reply_to: arrival.to,
          via: arrival.via,
          files,
        },
        options: {
          id: requestId(space.eid, `${arrival.via}:${arrival.id}`),
        },
        texted,
      }, person)
      if (!response.ok) {
        throw new Error('Operator text intake failed: ' + await response.text())
      }
      await response.body?.cancel()
      return { space, fresh: response.status == 202 }
    }
    return null
  }

  return {
    tell,
    spaceFor,
    phonedIn,
    arrived,
    textedOperator,
    textDoor,
    lineArrived,
  }
}
