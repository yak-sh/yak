// The connection: which host an extension is made for, the socket it holds
// to one space there once the person signed in, and the host's chat it frames
// in its side panel. A **configuration** is the host as data (`{name, origin,
// socket, panel?, description?, icon?}`), the one thing two of these extensions
// differ by. A **space** is where the person's agent runs, served at
// `<space>.<host>`.

import { protocols } from './wire.ts'

/** The host an extension is made for. */
export type Config = {
  /** What the person knows the host as, such as `yaks.app`. */
  name: string
  /** Where it signs in, such as `https://yaks.app`. */
  origin: string
  /** The socket a space's agent is reached on, `{space}` standing for the
   * space, such as `wss://yaks.app/manage/{space}/operator?browser=1`. */
  socket: string
  /** The host's chat with a space's agent, framed in the side panel, such as
   * `https://yaks.app/_operator-panel`. It opens with a ticket (`framed`),
   * which the extension asks for at `<panel>/lend` (`lending`). Without
   * one, the panel holds what the extension asks of the person alone. */
  panel?: string
  /** One line saying what the extension does, for the browser's listing. */
  description?: string
  /** The host's mark, the image file its favicon and app icon are drawn
   * from, which the build draws the extension's icons from. A file named in
   * a configuration file is found beside it. */
  icon?: string
}

/** A person signed in, with the space they chose. */
export type Signed = { token: string; space: string }

/** The configuration a JSON value holds, or a sentence saying what is wrong
 * with it. */
export let configOf = (v: unknown): Config | string => {
  if (!v || typeof v != 'object') return 'A configuration is a JSON object.'
  let { name, origin, socket, panel, description, icon }: Record<
    string,
    unknown
  > = { ...v }
  if (typeof name != 'string' || !name) return 'It needs a `name`.'
  if (typeof origin != 'string' || !origin) return 'It needs an `origin`.'
  let at: URL
  try {
    at = new URL(origin)
  } catch {
    return `Its origin, ${origin}, is not an address.`
  }
  if (at.origin != origin) {
    return `Its origin is written ${at.origin}, with no path.`
  }
  if (typeof socket != 'string' || !/^wss?:\/\/.*\{space\}/.test(socket)) {
    return 'It needs a `socket`, a ws(s) address with `{space}` in it.'
  }
  if (
    panel != null &&
    (typeof panel != 'string' || URL.parse(panel)?.protocol != 'https:')
  ) return 'Its `panel` is an https address.'
  if (description != null && typeof description != 'string') {
    return 'Its `description` is a sentence.'
  }
  if (icon != null && (typeof icon != 'string' || !icon)) {
    return 'Its `icon` names an image file.'
  }
  return {
    name,
    origin,
    socket,
    ...(panel ? { panel } : {}),
    ...(description ? { description } : {}),
    ...(icon ? { icon } : {}),
  }
}

let SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/// let config = { name: 'yaks.app', origin: 'https://yaks.app' }
/// spaceOf(config, ' Jeff ') -> 'jeff'
/// spaceOf(config, 'https://jeff.yaks.app/notes') -> 'jeff'
/// spaceOf(config, 'jeff.yaks.app') -> 'jeff'
/// spaceOf(config, 'not a space!') -> null
/** The space a person typed, as its name or its address, or null when it
 * names none. */
export let spaceOf = (
  config: Pick<Config, 'origin'>,
  typed: string,
): string | null => {
  let suffix = `.${new URL(config.origin).hostname}`
  let t = typed.trim().toLowerCase().replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#].*$/, '')
  let name = t.endsWith(suffix) ? t.slice(0, -suffix.length) : t
  return SLUG.test(name) ? name : null
}

/// spaceHost({ name: 'yaks.app', origin: 'https://yaks.app' }, 'jeff') -> 'jeff.yaks.app'
/** Where a space is served. */
export let spaceHost = (
  config: Pick<Config, 'origin'>,
  space: string,
): string => `${space}.${new URL(config.origin).host}`

/** The socket's address and subprotocols: the configured door for the
 * person's space, with the bearer token in the subprotocols (./wire.ts). */
export let socket = (
  config: Config,
  signed: Signed,
): { url: string; protocols: string[] } => ({
  url: config.socket.replaceAll('{space}', encodeURIComponent(signed.space)),
  protocols: protocols(signed.token),
})

/// let panel = 'https://yaks.app/_operator-panel'
/// lending({ panel }, 'jeff', 'chrome-extension://abc') -> 'https://yaks.app/_operator-panel/lend?space=jeff&parent=chrome-extension%3A%2F%2Fabc'
/// framed({ panel }, 'a.b') -> 'https://yaks.app/_operator-panel?ticket=a.b'
/** Where the extension, bearing its token, asks for a ticket to the chat of
 * `space`, to frame on its own origin, `parent`. */
export let lending = (
  config: Required<Pick<Config, 'panel'>>,
  space: string,
  parent: string,
): string => `${config.panel}/lend?${new URLSearchParams({ space, parent })}`

/** Where the chat opens with a ticket. */
export let framed = (
  config: Required<Pick<Config, 'panel'>>,
  ticket: string,
): string => `${config.panel}?${new URLSearchParams({ ticket })}`

/** A ticket to the host's chat, and the unix second it is spent at. */
export type Ticket = { ticket: string; until: number }

/// ticketOf({ ticket: 'a.b', until: 9 }) -> { ticket: 'a.b', until: 9 }
/// ticketOf({ message: 'Sign in again.' }) -> null
/** The ticket a host's answer holds, or null. */
export let ticketOf = (v: unknown): Ticket | null => {
  let { ticket, until } = (v ?? {}) as Record<string, unknown>
  return typeof ticket == 'string' && ticket && typeof until == 'number'
    ? { ticket, until }
    : null
}
