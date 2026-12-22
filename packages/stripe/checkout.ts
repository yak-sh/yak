// The one checkout open for a reference: reused as it stands, or expired
// before its replacement opens, so two of them are never both paid.
import type { Checkout } from '@yaks/host/payments'
import { ask, type Keyed, list } from './mod.ts'

type Session = {
  id: string
  mode: string
  status: string
  client_reference_id: string
  metadata?: Record<string, string>
  url?: string
}

let digest = async (fields: Record<string, unknown>): Promise<string> =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify(fields)),
      ),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('')

/** The address of the only open checkout for `reference`. `among` narrows the
 * sessions listed, `on` is the account they are made on, `ours` picks the
 * modes that compete, and `first` names the attempt none came before. */
export let sole = async (
  options: Keyed,
  at: {
    kind: string
    reference: string
    among: Record<string, string>
    first: string
    ours?: (mode: string) => boolean
    on?: string
  },
  fields: Record<string, unknown>,
): Promise<string> => {
  let fingerprint = await digest(fields)
  let open: Session[] = []
  let previous: string | undefined
  for await (
    let session of list<Session>(
      options,
      '/v1/checkout/sessions',
      at.among,
      at.on,
    )
  ) {
    if (
      session.client_reference_id != at.reference ||
      at.ours && !at.ours(session.mode)
    ) continue
    previous ??= session.id
    if (session.status == 'open') open.push(session)
  }
  let held = open.find((session) =>
    session.metadata?._checkout == fingerprint && session.url
  )
  for (let session of open) {
    if (session.id != held?.id) {
      await ask(
        options,
        `/v1/checkout/sessions/${encodeURIComponent(session.id)}/expire`,
        {},
        at.on,
      )
    }
  }
  if (held) return held.url!
  // The previous session is the durable identity of the next attempt. Two
  // callers seeing the same history create once through Stripe's idempotency.
  let made = await ask(
    options,
    '/v1/checkout/sessions',
    {
      ...fields,
      client_reference_id: at.reference,
      metadata: {
        ...fields.metadata as Record<string, string>,
        _checkout: fingerprint,
      },
    },
    at.on,
    'POST',
    `${at.kind}|${at.reference}|${previous ?? at.first}`,
  )
  let url = String(made.url ?? '')
  if (!url) throw new Error('stripe made a checkout session with no url')
  return url
}

/** One payer's plan checkout. */
export let checkout = (
  options: Keyed,
  asked: Checkout,
  fields: Record<string, unknown>,
): Promise<string> =>
  sole(options, {
    kind: 'plan',
    reference: asked.reference,
    among: { customer: asked.payer },
    first: asked.payer,
    ours: (mode) => mode == 'subscription',
  }, { ...fields, metadata: asked.tags })
