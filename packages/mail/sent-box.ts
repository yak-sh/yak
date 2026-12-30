// A purpose-limited bridge: the host signs a recipient, never a graph query.
// Only delivered letters to that exact address leave the box.
import type { Bundle, Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import { opened, signed } from '@yaks/secrets/signed'
import { sentTo, type Source } from './sent.ts'

export let PATH: string = '/mail/resend'
let label = 'mail/sent/recipient'
let emails = (
  handles: string[],
) => [
  ...new Set(
    handles.filter((h) =>
      typeof h == 'string' && /^[^\s@]+@[^\s@]+$/.test(h) && h.length <= 254
    ),
  ),
]
let headers = { 'cache-control': 'private, no-store' }

/** The box's fixed query, bound to the exact address in a short-lived ticket. */
export let boxHistory = (
  graph: Source,
  secret: () => string | undefined,
): (req: Request) => Promise<Response> =>
async (req) => {
  if (req.method !== 'GET') return new Response(null, { status: 405, headers })
  let key = secret()
  let token = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
  let grant = key && token && token.length <= 4096
    ? await opened<{ to: string; until: number }>(label, token, key)
    : null
  if (!grant || !(grant.until > Date.now()) || !emails([grant.to]).length) {
    return new Response(null, { status: 401, headers })
  }
  let address = grant.to
  // A separate email-only reader also works in stacks without @yaks/phone.
  let snapshot: Source = {
    read: () => [],
    messages: async () =>
      await graph.read(
        line`.mail.to=${address}&(.delivered|.deliver.accepted)&.fields=mail.from,mail.to,mail.at,mail.sign_in,doc,delivered.at,created.at`,
      ),
  }
  let { rows } = await sentTo(snapshot, [address])
  return Response.json(
    rows.map(({ entity, mail, doc, delivered, created }) => ({
      entity,
      mail,
      doc,
      delivered,
      created,
    })),
    { headers },
  )
}

/** The host's recipient-scoped source, bound to addresses it has verified. */
export let boxSource = (
  { url, secret, fetch: go = fetch }: {
    url: string
    secret: string
    fetch?: typeof fetch
  },
  verified: string[],
): Source => ({
  read: () => [],
  messages: async () =>
    (await Promise.all(
      emails(verified).map(async (to) => {
        let ticket = await signed(
          label,
          { to, until: Date.now() + 60_000 },
          secret,
        )
        let response = await go(new URL(PATH, url), {
          method: 'GET',
          headers: { authorization: `Bearer ${ticket}` },
          redirect: 'error',
        })
        if (!response.ok) {
          await response.body?.cancel()
          throw new Error(`Box correspondence returned HTTP ${response.status}`)
        }
        let rows = await response.json() as Bundle[]
        return rows.filter((b) => (b.mail as Comp | undefined)?.to === to)
      }),
    )).flat(),
})
