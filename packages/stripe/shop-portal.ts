import { ask, type Keyed } from './mod.ts'

let profiles = {
  gift: {
    name: 'yaks.app monthly gifts',
    key: 'yaks-gifts-portal-v1',
    features: {
      subscription_cancel: {
        enabled: true,
        mode: 'immediately',
        proration_behavior: 'none',
      },
    },
  },
  subscription: {
    name: 'yaks.app subscriptions',
    key: 'yaks-subscriptions-portal-v1',
    features: {
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
      subscription_cancel: {
        enabled: true,
        mode: 'at_period_end',
        proration_behavior: 'none',
      },
    },
  },
}

let configuration = async (
  options: Keyed,
  account: string | undefined,
  { name, key, features }: (typeof profiles)[keyof typeof profiles],
) => {
  let next: string | undefined
  do {
    let params = new URLSearchParams({ active: 'true', limit: '100' })
    if (next) params.set('starting_after', next)
    let page = await ask(
      options,
      `/v1/billing_portal/configurations?${params}`,
      undefined,
      account,
    ) as {
      data: { id: string; metadata?: { yaks?: string } }[]
      has_more: boolean
    }
    let held = page.data.find((c) => c.metadata?.yaks == name)
    if (held) return held.id
    next = page.has_more ? page.data.at(-1)?.id : undefined
  } while (next)
  let made = await ask(
    options,
    '/v1/billing_portal/configurations',
    { name, metadata: { yaks: name }, features },
    account,
    'POST',
    key,
  )
  if (!made.id) throw new Error('stripe made a portal configuration with no id')
  return String(made.id)
}

/** A portal that can cancel at period end but cannot invoice a plan change. */
export let renewalPortal = (options: Keyed): Promise<string> =>
  configuration(options, undefined, profiles.subscription)

export let shopPortal = async (
  options: Keyed,
  account: string,
  payer: string,
  subscription: string,
  back: string,
  purpose: keyof typeof profiles = 'gift',
) => {
  if (!account) throw new Error('a shop portal requires a connected account')
  let portal = await ask(options, '/v1/billing_portal/sessions', {
    customer: payer,
    return_url: back,
    configuration: await configuration(options, account, profiles[purpose]),
    ...(purpose == 'gift'
      ? {
        flow_data: {
          type: 'subscription_cancel',
          subscription_cancel: { subscription },
          after_completion: {
            type: 'redirect',
            redirect: { return_url: back },
          },
        },
      }
      : {}),
  }, account)
  if (!portal.url) throw new Error('stripe made a portal session with no url')
  return String(portal.url)
}
