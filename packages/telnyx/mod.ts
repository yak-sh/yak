// Telnyx: what its webhooks post, a sender over its HTTP API, and the
// commands and media stream of a call. Its
// webhooks are signed under @yaks/hook's `'telnyx'` scheme. The key is an argument; nothing here reads the environment.
// https://developers.telnyx.com/docs/messaging/messages/receiving-webhooks
// https://developers.telnyx.com/docs/messaging/messages/error-codes

import { AttemptFailure } from '@yaks/outside'
import { lazy } from '@yaks/fp'
import type { Observe } from '@yaks/outside'
import {
  addressed,
  Blocked,
  type Caller,
  Denied,
  exchange,
  fitted,
  type Heard,
  type Line,
  MOST,
  type Numbers,
  type Offer,
  othersIn,
  Quiet,
  quiet,
  type Receipt,
  segments,
  type Sender,
  type Text,
  texted,
  type TollFree,
  Unanswered,
  type Verification,
} from '@yaks/phone'
import { type Said, softphones } from './number-voice.ts'
import { stateName } from './states.ts'

/** Telnyx as data: its API, and the error codes that mean a carrier will not carry a text, in a person's words. */
export let TELNYX = {
  api: 'https://api.telnyx.com/v2',
  blocked: {
    '40010':
      'Carriers will not carry texts from this number until its business texting registration is approved.',
    '40300':
      'This person replied STOP, so carriers will not carry texts to them until they reply START.',
  } as Record<string, string>,
}

/** How a Telnyx sender is made. */
export type Telnyx = {
  /** the API key */
  key: string
  /** the messaging profile's name: its first number sends a text with no
   * `from`, and an RCS text names the profile */
  profile: string
  /** send from the profile's toll-free number when it has one, the number
   * a toll-free verification lets text before a 10DLC campaign is approved */
  tollFree?: boolean
  /** the API's base URL (default {@link TELNYX}.api) */
  api?: string
  fetch?: typeof fetch
  /** hears how Telnyx answers (@yaks/outside) */
  observe?: Observe
}

// The toll-free area codes of the North American plan.
let free = (number: string) => /^\+18(00|33|44|55|66|77|88)\d{7}$/.test(number)

type Account = Pick<Telnyx, 'key' | 'api' | 'fetch' | 'observe'>

/// operationOf('POST', '/calls/c1/actions/answer') -> 'POST calls'
/// operationOf('GET', '/phone_numbers?filter[phone_number]=1') -> 'GET phone_numbers'
/** What a call is counted as: its method and the product its path is under,
 * never an id or a number the path names. */
export let operationOf = (method: string, path: string): string =>
  `${method} ${path.split(/[/?]/)[1]}`

// A command on a call whose caller already hung up: nothing is left to do.
let ENDED = '90018'

// Telnyx's API with a key: a POST when there is a body, a GET otherwise,
// unless `method` says. A GET it does not answer is asked once more, and
// nothing else is.
// A refusal Telnyx lists in {@link TELNYX}.blocked rejects with
// {@link Blocked}; a 401 with {@link Denied}; a 429 with `Unsent`; a
// connection that failed or a 5xx with `Unanswered`, since it may have acted;
// anything else with an Error carrying Telnyx's words.
let requester = (
  { key, api = TELNYX.api, fetch: given, observe }: Account,
) =>
async (
  path: string,
  body?: unknown,
  method = body ? 'POST' : 'GET',
): Promise<Said> => {
  let { said, status, code, words } = await exchange(
    {
      service: 'Telnyx',
      name: operationOf(method, path),
      replay: { kind: method == 'GET' ? 'read' : 'never' },
      attempts: 2,
    },
    async (signal) => {
      // The global fetch as it is at the call, not as it was when this was made.
      let response = await (given ?? globalThis.fetch)(api + path, {
        method,
        headers: {
          authorization: `Bearer ${key}`,
          accept: 'application/json',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal,
      })
      let { status } = response
      let said = await response.json().catch(() => ({})) as Said
      let error = said.errors?.[0]
      let code = String(error?.code ?? '')
      let words = `Telnyx answered ${status} to ${path}: ${
        [
          code,
          error?.title,
          !path.startsWith('/credential_connections') && error?.detail,
        ].filter(Boolean).join(' ') ||
        'no reason given'
      }`
      if (quiet(status) && !TELNYX.blocked[code]) {
        throw new AttemptFailure({
          error: new Quiet(words, status == 429),
          response: response,
        })
      }
      return { said, status, code, words }
    },
    { observe },
  )
  if (status < 300 || code == ENDED) return said
  if (TELNYX.blocked[code]) throw new Blocked(TELNYX.blocked[code], code)
  if (status == 401) throw new Denied(words, code)
  throw new Error(words)
}

// The id of the messaging profile named `profile`.
let profileOf = async (call: ReturnType<typeof requester>, profile: string) => {
  let found = await call(
    `/messaging_profiles?filter[name][eq]=${encodeURIComponent(profile)}`,
  )
  let id = String((found.data as unknown as { id: string }[])?.[0]?.id ?? '')
  if (!id) throw new Error(`Telnyx has no messaging profile "${profile}"`)
  return id
}

/**
 * A {@link Sender} over Telnyx's messaging API. A text with an `agent` goes
 * as RCS, falling back to SMS from `from` on a phone without it. An SMS,
 * the fallback too, is cut to the segments carriers join into one text
 * (@yaks/phone `fitted`), ending with the text's `more`; a group's MMS is
 * not. Refusals reject as
 * {@link requester} says.
 */
export let telnyx = (
  { profile, tollFree, ...account }: Telnyx,
): Sender => {
  let call = requester(account)
  // The profile and its number, asked until they answer and kept as values
  // (@yaks/fp `lazy`): a client may serve many requests.
  let ours = lazy(async () => {
    let id = await profileOf(call, profile)
    let numbers = await call(`/messaging_profiles/${id}/phone_numbers`)
    let all = (numbers.data as unknown as { phone_number: string }[] ?? [])
      .map((n) => n.phone_number).filter(Boolean)
    let number = (tollFree ? all.find(free) : undefined) ?? all[0]
    if (!number) throw new Error(`"${profile}" has no number on Telnyx`)
    return { id, number }
  })
  return {
    from: async () => (await ours()).number,
    cuts: ({ text, agent, group }) =>
      !agent && !group?.length && segments(text) > MOST,
    send: async (
      { to, text, from, agent, group, more }: Text,
    ): Promise<Receipt> => {
      let sender = from ?? (await ours()).number
      let short = fitted(text, MOST, more)
      // A group text goes to everyone in it as one MMS, from a long code
      // only: Telnyx carries none on a toll-free number.
      let post = (path: string, body: object) => texted(() => call(path, body))
      let said = group?.length
        ? await post('/messages/group_mms', {
          from: sender,
          to: [to, ...group],
          text,
        })
        : agent
        ? await post('/messages/rcs', {
          agent_id: agent,
          to,
          messaging_profile_id: (await ours()).id,
          agent_message: { content_message: { text } },
          // The fallback's shape is from Telnyx's RCS guide's prose; no
          // example of it was found.
          sms_fallback: { from: sender, text: short },
        })
        : await post('/messages', { from: sender, to, text: short })
      return {
        ...said.data?.id ? { id: String(said.data.id) } : {},
        ...!group?.length && !agent && short != text ? { sent: short } : {},
      }
    },
  }
}

type Payload = {
  id?: string
  // What a command on the call was sent with, in base64, and how speaking ended.
  client_state?: string
  status?: string
  call_control_id?: string
  direction?: string
  type?: string
  text?: string
  body?: { text?: string; suggestion_response?: { text?: string } }
  // A text names its numbers as objects, a call as strings.
  from?: { phone_number?: string } | string
  to?: { phone_number?: string; agent_id?: string; status?: string }[] | string
  // Everyone in a group text, as numbers or as objects naming them.
  cc?: (string | { phone_number?: string })[]
  media?: { url?: string; content_type?: string }[]
  received_at?: string
  errors?: { code?: unknown; title?: string; detail?: string }[]
  // A call's STIR/SHAKEN: the originating carrier's attestation of the
  // caller's number (A, B or C), and whether its signature verified.
  shaken_stir_attestation?: string
  shaken_stir_validated?: boolean
}

let FAILED = ['sending_failed', 'delivery_failed']

let unbase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
let base64 = (bytes: Uint8Array) => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

// A greeted call carries its words as Telnyx's `client_state`, which every
// later webhook of the call repeats. Other calls carry none, or not this.
let GREET = 'greet:'
let greetState = (words: string) =>
  base64(new TextEncoder().encode(GREET + words))
let greetWords = (state = ''): string | undefined => {
  try {
    let said = new TextDecoder().decode(unbase64(state))
    return said.startsWith(GREET) ? said.slice(GREET.length) : undefined
  } catch {
    return undefined
  }
}

/**
 * What a Telnyx webhook says, once @yaks/hook finds it signed: a text that
 * arrived (SMS, MMS or RCS), what became of one that left, or neither for
 * any other event.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { heard } from '@yaks/telnyx'
 * let { arrival } = heard({
 *   data: {
 *     event_type: 'message.received',
 *     payload: {
 *       id: 'm1',
 *       type: 'SMS',
 *       text: 'Post the agenda',
 *       from: { phone_number: '+12695550142' },
 *       to: [{ phone_number: '+12695550100' }],
 *       received_at: '2026-11-04T00:00:00Z',
 *     },
 *   },
 * })
 * equal(arrival?.text, 'Post the agenda')
 * equal(arrival?.rcs, false)
 * ```
 */
export let heard = (event: unknown): Heard => {
  let data = (event as {
    data?: { event_type?: string; occurred_at?: string; payload?: Payload }
  })?.data
  let p = data?.payload
  let call = p?.call_control_id
  if (call && data!.event_type == 'call.initiated') {
    // A call this account places rings here too; only one that came in is
    // somebody calling.
    if (p!.direction != 'incoming') return {}
    return {
      ring: {
        id: call,
        from: String(p!.from ?? ''),
        to: String(p!.to ?? ''),
        at: data!.occurred_at ?? new Date().toISOString(),
        // Only full attestation, verified, says the caller holds the number.
        // Telnyx sends it only where the connection has SHAKEN/STIR on, and
        // in lower case ("a", seen live 2026-11-20).
        ...p!.shaken_stir_attestation?.toUpperCase() == 'A' &&
            p!.shaken_stir_validated
          ? { attested: true }
          : {},
      },
    }
  }
  if (call && data!.event_type == 'call.hangup') return { ended: { id: call } }
  let words = call ? greetWords(p!.client_state) : undefined
  if (call && words != null) {
    if (data!.event_type == 'call.answered') {
      return { greeting: { id: call, words } }
    }
    // A caller who hung up first left nothing to hang up.
    return data!.event_type == 'call.speak.ended' && p!.status != 'call_hangup'
      ? { greeting: { id: call } }
      : {}
  }
  if (!p?.id) return {}
  if (data!.event_type == 'message.received') {
    let rcs = p.type == 'RCS'
    let to = (p.to as Exclude<Payload['to'], string>)?.[0]
    let from = (p.from as { phone_number?: string })?.phone_number ?? ''
    let at = (rcs ? to?.agent_id : to?.phone_number) ?? ''
    let group = othersIn(
      { from, to: at },
      (p.cc ?? []).map((n) => typeof n == 'string' ? n : n.phone_number ?? ''),
    )
    return {
      arrival: {
        id: p.id,
        from,
        to: at,
        ...group ? { group } : {},
        text: p.text ?? p.body?.text ?? p.body?.suggestion_response?.text ??
          '',
        at: p.received_at ?? new Date().toISOString(),
        rcs,
        media: (p.media ?? []).flatMap((m) =>
          m.url ? [{ url: m.url, type: m.content_type ?? '' }] : []
        ),
      },
    }
  }
  if (data!.event_type == 'message.finalized') {
    let status = (p.to as Exclude<Payload['to'], string>)?.[0]?.status ?? ''
    if (!FAILED.includes(status)) return { outcome: { id: p.id } }
    let error = p.errors?.[0]
    let code = String(error?.code ?? '')
    return {
      outcome: {
        id: p.id,
        failed: {
          code,
          reason: TELNYX.blocked[code] ??
            ([code, error?.title, error?.detail].filter(Boolean).join(' ') ||
              status),
          blocked: code in TELNYX.blocked,
        },
      },
    }
  }
  return {}
}

/**
 * Telnyx's Call Control commands for a call that rang on a number whose voice
 * connection is a Call Control application. Answering streams the call's
 * audio both ways over a WebSocket, as μ-law at 8 kHz, the telephone's own,
 * so nothing is transcoded.
 * https://developers.telnyx.com/docs/voice/programmable-voice/media-streaming
 */
export let caller = (
  o: Account,
): Caller => {
  let call = requester(o)
  let act = (id: string, action: string, body: object = {}) =>
    call(`/calls/${encodeURIComponent(id)}/actions/${action}`, body)
      .then(() => {})
  return {
    answer: (id, stream) =>
      act(id, 'answer', {
        stream_url: stream,
        stream_track: 'inbound_track',
        stream_bidirectional_mode: 'rtp',
        stream_bidirectional_codec: 'PCMU',
        // A ring sent again while the first is still being answered is
        // answered once: Telnyx ignores a command id it had within a minute.
        command_id: `answer-${id}`,
      }),
    greet: (id, words) =>
      act(id, 'answer', { client_state: greetState(words) }),
    say: (id, words) =>
      act(id, 'speak', {
        payload: words,
        voice: 'Telnyx.KokoroTTS.af',
        language: 'en-US',
        client_state: greetState(words),
        command_id: `say-${id}`,
      }),
    reject: (id) => act(id, 'reject', { cause: 'CALL_REJECTED' }),
    hangup: (id) => act(id, 'hangup'),
    // https://developers.telnyx.com/api/call-control/retrieve-call-status
    held: (id) =>
      call(`/calls/${encodeURIComponent(id)}`)
        .then(({ data }) => !!data?.is_alive),
  }
}

/**
 * Telnyx's media stream: what its frames mean, and the frames that play
 * audio to the caller, stop it, and mark where it ends.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { line } from '@yaks/telnyx'
 * equal(
 *   line.frame('{"event":"media","media":{"track":"inbound","payload":"AQI="}}'),
 *   { audio: new Uint8Array([1, 2]) },
 * )
 * equal(JSON.parse(line.play(new Uint8Array([1, 2]))), {
 *   event: 'media',
 *   media: { payload: 'AQI=' },
 * })
 * ```
 */
export let line: Line = {
  format: { encoding: 'mulaw', rate: 8000 },
  // Telnyx lists an inbound minute at $0.002 plus its SIP trunking fee, and
  // the media stream at $0.0035 a minute (telnyx.com/pricing/call-control,
  // 2026-11-05); the trunking fee for a toll-free number is unlisted there,
  // so this rounds up until an invoice says otherwise.
  perMinute: 0.0125,
  frame: (data) => {
    let f: {
      event?: string
      start?: { call_control_id?: string }
      media?: { track?: string; payload?: string }
      mark?: { name?: string }
    }
    try {
      f = JSON.parse(data)
    } catch {
      return {}
    }
    if (f.event == 'start') {
      return { start: { call: String(f.start?.call_control_id ?? '') } }
    }
    if (f.event == 'media' && f.media?.payload && f.media.track != 'outbound') {
      return { audio: unbase64(f.media.payload) }
    }
    if (f.event == 'stop') return { stop: true }
    if (f.event == 'mark') return { played: String(f.mark?.name ?? '') }
    return {}
  },
  play: (audio) =>
    JSON.stringify({ event: 'media', media: { payload: base64(audio) } }),
  clear: () => JSON.stringify({ event: 'clear' }),
  mark: (name) => JSON.stringify({ event: 'mark', mark: { name } }),
}

// What Telnyx calls a toll-free verification's state, as @yaks/phone's.
let STATUS: Record<string, Verification['status']> = {
  'Verified': 'verified',
  'Rejected': 'rejected',
  'Waiting For Customer': 'needed',
}

type Request = {
  id?: string
  verificationStatus?: string
  reason?: string | null
  phoneNumbers?: { phoneNumber?: string }[]
}

// A verification request as Telnyx answers it, whole or under `data`.
let stands = (said: Said & Request): Verification => {
  let r = (said.data ?? said) as Request
  let word = r.verificationStatus ?? ''
  return {
    id: String(r.id ?? ''),
    number: r.phoneNumbers?.[0]?.phoneNumber ?? '',
    status: STATUS[word] ?? 'pending',
    said: word,
    ...(r.reason ? { reason: r.reason } : {}),
  }
}

// A toll-free verification in Telnyx's fields
// (developers.telnyx.com, `TFVerificationRequest`).
let form = (f: TollFree) => {
  let b = f.business
  return {
    businessName: b.name,
    ...(b.dba ? { doingBusinessAs: b.dba } : {}),
    corporateWebsite: b.website,
    businessAddr1: b.address.street,
    ...(b.address.street2 ? { businessAddr2: b.address.street2 } : {}),
    businessCity: b.address.city,
    businessState: stateName(b.address.state),
    businessZip: b.address.zip,
    entityType: b.entity.toUpperCase(),
    ...(b.registration
      ? {
        businessRegistrationNumber: b.registration.number,
        businessRegistrationType: b.registration.type,
        businessRegistrationCountry: b.registration.country,
      }
      : {}),
    businessContactFirstName: f.contact.first,
    businessContactLastName: f.contact.last,
    businessContactEmail: f.contact.email,
    businessContactPhone: f.contact.phone,
    messageVolume: f.volume,
    phoneNumbers: [{ phoneNumber: f.number }],
    useCase: f.useCase,
    useCaseSummary: f.summary,
    productionMessageContent: f.sample,
    optInWorkflow: f.optIn,
    optInWorkflowImageURLs: f.optInImages.map((url) => ({ url })),
    additionalInformation: f.more ?? '',
    ...(f.confirmation ? { optInConfirmationResponse: f.confirmation } : {}),
    ...(f.help ? { helpMessageResponse: f.help } : {}),
    ...(f.keywords ? { optInKeywords: f.keywords } : {}),
    ...(f.privacy ? { privacyPolicyURL: f.privacy } : {}),
    ...(f.terms ? { termsAndConditionURL: f.terms } : {}),
    ...(f.reseller ? { isvReseller: f.reseller } : {}),
  }
}

type Available = {
  phone_number?: string
  region_information?: { region_type?: string; region_name?: string }[]
  cost_information?: {
    upfront_cost?: string
    monthly_cost?: string
    currency?: string
  }
  features?: { name?: string }[]
}

/**
 * Telnyx's numbers: its search of what is on offer, a number order onto the
 * messaging profile `profile`, deleting a number to give it back, and its
 * toll-free verification requests.
 * https://developers.telnyx.com/docs/numbers/phone-numbers/number-orders
 */
export let numbers = (
  { profile, calls, outbound, ...account }:
    & Account
    & Pick<Telnyx, 'profile'>
    & {
      /** the Call Control application that brings a number's calls here */
      calls?: string
      outbound?: string
    },
): Numbers => {
  let call = requester(account)
  let holding = async (number: string) => {
    let found = await call(
      `/phone_numbers?filter[phone_number]=${encodeURIComponent(number)}`,
    )
    return ((found.data ?? []) as unknown as {
      id?: string
      phone_number?: string
      status?: string
      connection_id?: string | null
    }[]).find((n) => n.phone_number == number)
  }
  let held = async (number: string) => {
    let id = (await holding(number))?.id
    if (!id) throw new Error(`Telnyx holds no number ${number} here`)
    return id
  }
  let voice = outbound ? softphones(call, outbound) : undefined
  return {
    ...voice,
    find: async (s) => {
      let q = new URLSearchParams({
        'filter[country_code]': s.country ?? 'US',
        'filter[features][]': 'sms',
        'filter[limit]': String(s.limit ?? 5),
      })
      if (s.tollFree) q.set('filter[phone_number_type]', 'toll_free')
      if (s.area) q.set('filter[national_destination_code]', s.area)
      if (s.region) q.set('filter[administrative_area]', s.region)
      if (s.city) q.set('filter[locality]', s.city)
      // Telnyx matches digits within the national number, so one number
      // is found by its digits after the country code (+1 here).
      let digits = s.number?.replace(/^\+1?/, '') ?? s.contains
      if (digits) q.set('filter[phone_number][contains]', digits)
      let said = await call(`/available_phone_numbers?${q}`)
      return ((said.data ?? []) as unknown as Available[]).flatMap(
        (n): Offer[] => {
          let number = n.phone_number
          if (!number || (s.number && number != s.number)) return []
          let has = (f: string) => !!n.features?.some((x) => x.name == f)
          let region = (t: string) =>
            n.region_information?.find((r) => r.region_type == t)?.region_name
          let place = [region('rate_center'), region('state')].filter(Boolean)
            .join(', ')
          return [{
            ...place ? { place } : {},
            number,
            upfront: Number(n.cost_information?.upfront_cost ?? 0),
            monthly: Number(n.cost_information?.monthly_cost ?? 0),
            currency: n.cost_information?.currency ?? 'USD',
            sms: has('sms'),
            voice: has('voice'),
          }]
        },
      )
    },
    buy: async (number) => {
      let messaging_profile_id = await profileOf(call, profile)
      let said: Said
      try {
        said = await call('/number_orders', {
          phone_numbers: [{ phone_number: number }],
          messaging_profile_id,
        })
      } catch (error) {
        // Telnyx may have placed an order it did not answer: `ordered` finds
        // the number once the account holds it.
        if (!(error instanceof Unanswered)) throw error
        return { number, order: '', status: 'pending' }
      }
      let order = said.data as { id?: string; status?: string } | undefined
      if (order?.status == 'failure') {
        throw new Error(`Telnyx could not complete the order for ${number}`)
      }
      return {
        number,
        order: String(order?.id ?? ''),
        status: order?.status == 'success' ? 'held' : 'pending',
      }
    },
    // A number still being bought, or whose purchase failed, is listed too.
    ordered: async (number) => (await holding(number))?.status == 'active',
    // Only a number whose calls go nowhere is given a route: one routed
    // elsewhere by hand keeps its own. Shutting calls needs nothing here, as
    // the host refuses a call to a number in the trash when it rings.
    allow: async (number, ways, submit) => {
      await voice?.allow?.(number, ways, submit)
      if (!calls || !ways.in) return
      let held = await holding(number)
      if (!held?.id || held.connection_id) return
      let found = await call(
        `/call_control_applications?filter[application_name][contains]=${
          encodeURIComponent(calls)
        }`,
      )
      let app = ((found.data ?? []) as unknown as {
        id?: string
        application_name?: string
      }[]).find((a) => a.application_name == calls)
      if (!app?.id) throw new Error(`Telnyx has no application "${calls}"`)
      await call(
        `/phone_numbers/${held.id}`,
        { connection_id: String(app.id) },
        'PATCH',
      )
    },
    release: async (number) => {
      await voice?.cleanup?.(number)
      await call(`/phone_numbers/${await held(number)}`, undefined, 'DELETE')
    },
    verify: async (f) =>
      stands(await call('/messaging_tollfree/verification/requests', form(f))),
    verification: async (id) =>
      stands(
        await call(
          `/messaging_tollfree/verification/requests/${encodeURIComponent(id)}`,
        ),
      ),
  }
}

/**
 * The number Telnyx says a trunk call's caller holds. It writes its verdict as
 * `verstat` on the number it asserts: `TN-Validation-Passed` alone is full
 * attestation, verified; `-B` and `-C` are the lesser ones.
 * https://developers.telnyx.com/docs/voice/stir-shaken/sip-header-parameters
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { attests } from '@yaks/telnyx'
 * let said = (verstat: string) =>
 *   attests({
 *     'p-asserted-identity':
 *       `"Ana" <sip:+12695550142@sip.telnyx.com;verstat=${verstat}>`,
 *   })
 * equal(said('TN-Validation-Passed'), '+12695550142')
 * equal(said('TN-Validation-Passed-B'), undefined)
 * ```
 */
export let attests = (headers: Record<string, string>): string | undefined => {
  let uri = addressed(headers['p-asserted-identity']) ?? ''
  let [at, ...params] = uri.split('?')[0].split(';')
  let said = params.map((p) => p.toLowerCase())
    .filter((p) => p.startsWith('verstat='))
  return said.join() == 'verstat=tn-validation-passed'
    ? /^sips?:(\+?\d+)@/i.exec(at)?.[1]
    : undefined
}

/** The transport plugged into @yaks/phone's provider boundary. */
export let provider: import('@yaks/phone').Provider = {
  needs: ['key', 'profile'],
  scheme: 'telnyx',
  heard,
  sender: (options) => {
    if (!options.key || !options.profile) {
      throw new Error('a telnyx sender needs `key` and `profile`')
    }
    return telnyx({ ...options, key: options.key, profile: options.profile })
  },
  caller: (options) => {
    if (!options.key) throw new Error('a telnyx caller needs `key`')
    return caller({ ...options, key: options.key })
  },
  line,
  attests,
  numbers: (options) => {
    if (!options.key || !options.profile) {
      throw new Error('telnyx numbers need `key` and `profile`')
    }
    return numbers({ ...options, key: options.key, profile: options.profile })
  },
}
