export let MACHINE_BROWSER_PATH = '/api/managed-browser/machine'
export let MACHINE_BROWSER_PROTOCOL = 'yak-browser'
export let MACHINE_CAPACITY = 2
export let EXTENSION_DOWNLOAD = 20_000
export let EXTENSION_UNAVAILABLE = 4400
export let MAX_FRAME = 2 * 1024 * 1024

/** How long a connector waits before it dials again, given its last wait. A
 * lost network is tried again within 30 s. A refusal (a 4xx) stands until
 * someone changes the registration, and each try wakes the space's Operator,
 * so its wait doubles up to an hour.
 */
/// redial(16_000, false) -> 30_000
/// redial(30_000, true) -> 60_000
/// redial(3_600_000, true) -> 3_600_000
/// redial(3_600_000, false) -> 30_000
export let redial = (last: number, refused: boolean): number =>
  Math.min(refused ? 3_600_000 : 30_000, last * 2)

/** Whether a socket's error says the server refused it, not that the network
 * failed. Deno words the status one way over ws and another over wss. */
/// refusedBy('failed to connect to WebSocket: Invalid status code: 404') -> true
/// refusedBy('failed to connect to WebSocket: Invalid status code 404 Not Found') -> true
/// refusedBy('failed to connect to WebSocket: Invalid status code: 503') -> false
export let refusedBy = (message: string): boolean =>
  /status code:? 4\d\d\b/.test(message)

export type Packet =
  | { kind: 'open'; id: string; hosts: string[]; extension?: string }
  | { kind: 'close'; id: string; reason?: 'extension' }
  | { kind: 'data'; id: string; data: string }

export let browserHosts = (hosts: unknown): hosts is string[] =>
  Array.isArray(hosts) && hosts.length > 0 && hosts.length <= 32 &&
  hosts.every((host: unknown) =>
    typeof host == 'string' && host.length <= 253 &&
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)
  )

/** An extension build is a ZIP at an https address the machine fetches. */
export let extensionAddress = (value: unknown): value is string => {
  if (typeof value != 'string' || value.length > 2_048) return false
  try {
    let url = new URL(value)
    return url.protocol == 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

export let packet = (raw: unknown): Packet | undefined => {
  if (typeof raw != 'string' || raw.length > MAX_FRAME) return
  try {
    let message = JSON.parse(raw)
    if (!message || typeof message.id != 'string' || message.id.length != 36) {
      return
    }
    if (
      message.kind == 'open' && browserHosts(message.hosts) &&
      (message.extension == null || extensionAddress(message.extension))
    ) {
      let { id, hosts, extension } = message
      return { kind: 'open', id, hosts, ...extension ? { extension } : {} }
    }
    if (message.kind == 'close') {
      return {
        kind: 'close',
        id: message.id,
        ...message.reason == 'extension' ? { reason: 'extension' } : {},
      }
    }
    if (message.kind == 'data' && typeof message.data == 'string') {
      return { kind: 'data', id: message.id, data: message.data }
    }
  } catch {
    return
  }
}
