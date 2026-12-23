// Dispatch verified payment webhooks at `/<via>/<door>`. The provider verifies
// the request and returns a platform event; the host supplies the consumers.
// Keep the configured provider paths so existing deliveries do not need to
// be registered again. The host must allow server-to-server requests without
// an Origin header and return a failure after verification if handling fails.
import type { Bought, Changed, Heard, Payments } from '@yaks/host/payments'

type ShopEvent = Exclude<Heard, Bought | Changed>

/** Payment lending and the verified-event consumers for one deployment. */
export type PaymentHost = {
  via: string
  primary: () => Promise<Payments>
  sandbox: () => Promise<Payments>
  namedPayer: (heard: Changed | Bought) => Promise<unknown>
  subscribed: (heard: Changed) => Promise<string>
  renewalBought: (heard: Bought) => Promise<string>
  domainBought: (heard: Bought) => Promise<string>
  shopped: (heard: ShopEvent) => Promise<string>
  sandboxGift: (heard: Extract<Heard, { account: unknown }>) => Promise<string>
  defect: (error: Error, at: { request: string }) => void
}

// The doors are on the open internet, so what they file has a ceiling: per
// isolate, per minute, the way unseen.ts caps a crash-looping page. Only a
// refusal that can mean our secret is wrong is filed at all (`ours`): a
// well-formed signature that does not match is worth seeing once and never a
// hundred times an hour, and a request with no signature is a stranger's.
let FILED = 6
let filed = new Map<string, { minute: number; n: number }>()

let hushed = (what: string) => {
  let minute = Math.floor(Date.now() / 60_000)
  let hit = filed.get(what)
  if (!hit || hit.minute != minute) {
    filed.set(what, { minute, n: 1 })
    return false
  }
  return ++hit.n > FILED
}

let json = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

/** What one verified event did, which is what its door says back: the
 * provider ignores the body, and a person reading the logs does not. */
export let applied = async (
  host: PaymentHost,
  heard: Heard,
): Promise<string> => {
  if (heard.about == 'subscription' || heard.about == 'purchase') {
    await host.namedPayer(heard)
  }
  return heard.about == 'subscription'
    ? host.subscribed(heard)
    : heard.about == 'purchase'
    ? heard.tags.renewal
      ? host.renewalBought(heard)
      : heard.tags.domain
      ? host.domainBought(heard)
      : 'nothing to do'
    : host.shopped(heard)
}

/**
 * The provider's door at this request's path, answered; null where it lends
 * none there. Until a door's secret is set it answers 503 in one sentence and
 * files that once a minute: what is missing is only what its events would
 * have told us, and the secret is the owner's to set (README.md).
 */
export let paymentDoor = async (
  req: Request,
  host: PaymentHost,
): Promise<Response | null> => {
  let path = new URL(req.url).pathname
  let prefix = `/${host.via}/`
  let name = path.slice(prefix.length)
  if (!path.startsWith(prefix) || name.includes('/')) return null
  let test = name == 'connect-test'
  let { doors } = await (test ? host.sandbox() : host.primary())
  let door = test ? 'connect' : name
  if (!Object.hasOwn(doors, door)) return null
  if (req.method != 'POST') {
    return json(405, 'method_not_allowed', 'post the event here')
  }
  let where = `POST ${path}`
  let said = await doors[door](req)
  if (!said) {
    if (!hushed(`${name} unset`)) {
      host.defect(
        new Error(
          `${path} has no secret to verify with — an event went unread`,
        ),
        { request: where },
      )
    }
    return json(503, 'not_switched_on', 'this door is not switched on here')
  }
  if ('refused' in said) {
    if (said.ours && !hushed(`${name} ${said.refused}`)) {
      host.defect(new Error(said.refused), { request: where })
    }
    return json(400, 'bad_signature', said.refused)
  }
  // A failure past this line is ours, so it throws: index.ts files it and
  // answers a 5xx, and the provider delivers again. That is exactly what we
  // want for a store that was busy or a call to the provider that timed out.
  let heard = said.heard
  let did = test
    ? 'account' in heard ? await host.sandboxGift(heard) : 'not a test gift'
    : await applied(host, heard)
  return Response.json({ received: true, did })
}
