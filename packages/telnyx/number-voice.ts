// Outbound SIP accounts for held numbers. The DID itself stays on its inbound
// Call Control application. Only accounts named by this integration are edited.
import {
  type Call,
  CallStopError,
  type Login,
  type SubmitLogin,
  type Voice,
} from '@yaks/phone'
import { Unsent } from '@yaks/host/senders'

export type Said = {
  data?: Record<string, unknown> & { id?: string }
  meta?: { total_pages?: number }
  errors?: { code?: unknown; title?: string; detail?: string }[]
}

type Ask = (path: string, body?: unknown, method?: string) => Promise<Said>
type Connection = {
  id: string
  connection_name: string
  active: boolean
  user_name?: string
  password?: string
  sip_uri_calling_preference?: string
  outbound?: {
    ani_override?: string
    ani_override_type?: string
    outbound_voice_profile_id?: string
  }
}

let pages = async <T>(
  ask: Ask,
  path: string,
  query: URLSearchParams,
): Promise<T[]> => {
  let rows: T[] = []
  for (let page = 1;; page++) {
    query.set('page[number]', String(page))
    query.set('page[size]', '100')
    let said = await ask(`${path}?${query}`)
    rows.push(...(said.data ?? []) as T[])
    if (page >= (said.meta?.total_pages ?? 1)) return rows
  }
}

let prefix = (number: string) => `yaks-number-${number.slice(1)}-`
let pathOf = (id: string) => `/credential_connections/${encodeURIComponent(id)}`
let listed = async (ask: Ask, number: string): Promise<Connection[]> => {
  let start = prefix(number)
  return (await pages<Connection>(
    ask,
    '/credential_connections',
    new URLSearchParams({
      'filter[connection_name][contains]': start,
    }),
  )).filter((c) => c.connection_name.startsWith(start))
}

let profileOf = async (ask: Ask, profile: string) => {
  let { data: p } = await ask(
    `/outbound_voice_profiles/${encodeURIComponent(profile)}`,
  )
  let spend = Number(p?.daily_spend_limit)
  let rate = Number(p?.max_destination_rate)
  if (
    p?.enabled !== true || p.daily_spend_limit_enabled !== true ||
    !(spend > 0 && spend <= 5) || !(rate > 0 && rate <= 0.05) ||
    !Array.isArray(p.whitelisted_destinations) ||
    p.whitelisted_destinations.join() != 'US'
  ) {
    throw new Error(
      'Telnyx softphones need an enabled US profile capped at $5 per day and $0.05 per minute',
    )
  }
}

let active = async (ask: Ask, c: Connection, open: boolean) => {
  if (c.active === open) return
  await ask(pathOf(c.id), { active: open }, 'PATCH')
}

let paired = (c: Connection, number: string, profile: string) =>
  c.sip_uri_calling_preference == 'disabled' &&
  c.outbound?.ani_override == number &&
  c.outbound.ani_override_type == 'always' &&
  c.outbound.outbound_voice_profile_id == profile

let reconcile = async (
  ask: Ask,
  number: string,
  profile: string,
  voice: Voice,
) => {
  let rows = await listed(ask, number)
  let names = new Set(
    voice.seats.filter((seat) => voice.requested?.includes(seat)).map((seat) =>
      prefix(number) + seat
    ),
  )
  let revoked = new Set(voice.revoked?.map((seat) => prefix(number) + seat))
  let open = voice.in && voice.out
  if (
    open && rows.some((c) =>
      !c.active && names.has(c.connection_name) &&
      !revoked.has(c.connection_name)
    )
  ) {
    await profileOf(ask, profile)
  }
  let errors: unknown[] = []
  for (let c of rows) {
    try {
      if (revoked.has(c.connection_name) || !names.has(c.connection_name)) {
        await active(ask, c, false)
        await ask(pathOf(c.id), undefined, 'DELETE')
      } else {
        await active(ask, c, open && paired(c, number, profile))
      }
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length) {
    throw new CallStopError({ in: !voice.in, out: false }, errors)
  }
}

let userOf = async (name: string) => {
  let bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(name),
  )
  return 'yaks' + new Uint8Array(bytes).slice(0, 14).toHex()
}

let signIn = async (
  ask: Ask,
  number: string,
  profile: string,
  seat: string,
  voice: Voice,
  submit?: SubmitLogin,
): Promise<Login> => {
  if (
    !voice.in || !voice.out || !voice.seats.includes(seat) ||
    !voice.requested?.includes(seat)
  ) {
    throw new Error('Outgoing calls are unavailable for this number')
  }
  await profileOf(ask, profile)
  let name = prefix(number) + seat
  let c = (await listed(ask, number)).find((c) => c.connection_name == name)
  let path = '/credential_connections'
  let { data } = c ? await ask(pathOf(c.id)) : await (async () => {
    if (!submit || !await submit(seat)) {
      throw new Unsent(
        'The softphone sign-in is being prepared. Try again shortly.',
      )
    }
    // A retry first finds the same carrier account; Telnyx also requires that
    // its SIP username be unique. The password is kept only at the carrier.
    return await ask(path, {
      connection_name: name,
      user_name: await userOf(name),
      password: `Yk7${crypto.randomUUID().replaceAll('-', '')}`,
      active: false,
      sip_uri_calling_preference: 'disabled',
      outbound: {
        ani_override: number,
        ani_override_type: 'always',
        outbound_voice_profile_id: profile,
        channel_limit: 1,
      },
    })
  })()
  let row = data as Connection | undefined
  if (
    !row?.id || !row.user_name || !row.password ||
    row.connection_name != name || !paired(row, number, profile)
  ) {
    throw new Error(
      'Telnyx did not confirm the softphone sign-in and its caller ID',
    )
  }
  await active(ask, row, true)
  return {
    server: 'sip.telnyx.com',
    user: row.user_name,
    password: row.password,
  }
}

type Detail = {
  id?: string
  record_type?: string
  caller_number?: string
  direction?: string
  outbound_profile_id?: string
  is_callcontrol?: boolean
  finished_at?: string
  billed_sec?: number
  cost?: string
  currency?: string
}

let records = async (
  ask: Ask,
  number: string,
  profile: string,
  since: string,
): Promise<Call[]> => {
  let rows = await pages<Detail>(
    ask,
    '/detail_records',
    new URLSearchParams({
      'filter[record_type]': 'sip-trunking',
      'filter[direction]': 'outbound',
      'filter[caller_number]': number,
      'filter[outbound_profile_id]': profile,
      'filter[finished_at][gt]': since,
      sort: 'finished_at',
    }),
  )
  let calls = new Map<string, Call>()
  for (let c of rows) {
    // The inbound Operator already charges its minutes and speech. Neither
    // those records nor unrelated outbound Call Control legs belong here.
    if (
      c.record_type != 'sip-trunking' || c.direction != 'outbound' ||
      c.is_callcontrol !== false ||
      c.caller_number != number || c.outbound_profile_id != profile || !c.id ||
      !c.finished_at
    ) continue
    let at = new Date(c.finished_at).toISOString()
    if (at <= since) continue
    let cost = Number(c.cost)
    if (
      c.currency != 'USD' || c.cost == null || !Number.isFinite(cost) ||
      cost < 0
    ) throw new Error('Invalid Telnyx call cost')
    calls.set(c.id, { id: c.id, at, seconds: c.billed_sec ?? 0, cost })
  }
  return [...calls.values()].sort((a, b) => a.at.localeCompare(b.at))
}

export let softphones = (
  ask: Ask,
  profile: string,
): Pick<
  import('@yaks/phone').Numbers,
  'allow' | 'login' | 'calls' | 'callOverlap' | 'cleanup' | 'outboundOnly'
> => ({
  outboundOnly: true,
  allow: (number, voice) => reconcile(ask, number, profile, voice),
  login: (number, seat, voice, submit) =>
    signIn(ask, number, profile, seat, voice, submit),
  calls: (number, since) => records(ask, number, profile, since),
  callOverlap: 2 * 86_400_000,
  cleanup: (number) =>
    reconcile(ask, number, profile, {
      in: false,
      out: false,
      seats: [],
      legacy: null,
    }),
})
