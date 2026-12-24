// One name selects one sender. The host lends its senders by name, a provider
// among them by naming its plugin in the config (@yaks/resend,
// @yaks/cloudflare-mail); mail owns the selection and leaves a letter waiting
// while its sender cannot send.
//
// A sending domain is verified at one provider, so a letter from it can leave
// only through that provider's sender: `domains` names the sender for each
// such domain, and every other letter goes through `via`. The choice is made
// per letter, from its From address. Letters wait as a whole only when no
// sender can send; a letter whose own sender cannot send yet is Unsent.
import type { Host } from '@yaks/host'
import { afresh, type Built } from '@yaks/host/senders'
import { parts } from './addr.ts'
import type { Transport } from './options.ts'
import { stash } from './stash.ts'

// The sender one name selects, or why it cannot send yet.
let named = (via: string, host?: Pick<Host, 'senders'> | null): Built => {
  if (host?.senders && Object.hasOwn(host.senders, via)) {
    let sender = host.senders[via]
    let waiting = sender.waiting?.()
    return waiting ? { waiting } : { sender }
  }
  return via == 'stash'
    ? { sender: stash() }
    : { waiting: `no sender called ${JSON.stringify(via)}` }
}

/** The sender a transport selects from the host's, or why it cannot send yet.
 * `stash` is the built-in one that keeps letters in memory. */
export let post = (
  said: Transport,
  host?: Pick<Host, 'senders'> | null,
): Built => {
  let routes = new Map(
    Object.entries(said.domains ?? {}).map((
      [d, via],
    ) => [d.toLowerCase(), via]),
  )
  let names = [...new Set([said.via, ...routes.values()])]
  if (names.length == 1) return named(said.via, host)
  let built = names.map((via) => named(via, host))
  if (built.every((b) => !b.sender)) return built[0]
  let of = (from: string) =>
    routes.get(parts(from)?.[1].toLowerCase() ?? '') ?? said.via
  return {
    sender: {
      send: (m) => afresh(() => named(of(m.from), host)).send(m),
      once: async (m) => !!await named(of(m.from), host).sender?.once?.(m),
    },
  }
}
