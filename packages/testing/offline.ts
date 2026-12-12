// A test never reaches an outside service, much less spends money at one. The
// runner's runtime preloads `offline()`: the global fetch and WebSocket answer
// only this machine and the names reserved for tests, and the provider keys a
// shell may export are gone before any test reads them. A test of code that
// calls out hands it a fake fetch, or a mock model (@yaks/mock).

/** Hosts a test may reach: this machine, and the names RFC 2606 and 6761
 * reserve for tests and examples, which no outside service answers. */
let LOCAL = /^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1?\]|::1?)$/
let RESERVED =
  /(^|\.)(localhost|test|example|invalid)$|^example\.(com|net|org)$/

/// near('http://127.0.0.1:8080/x') -> true
/// near('https://app.localhost/') -> true
/// near('https://shop.test/') -> true
/// near('data:text/plain,hi') -> true
/// near('https://api.openai.com/v1/responses') -> false
/** Whether a test may reach `url`: not a host on the network outside. */
export let near = (url: string | URL): boolean => {
  let u = new URL(url)
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return true
  let host = u.hostname.toLowerCase()
  return LOCAL.test(host) || RESERVED.test(host)
}

/** Credentials a shell may export that pay or sign in somewhere outside. */
let KEYS =
  /^(OPENAI_.*|ANTHROPIC_API_KEY|OPENROUTER_.*|GEMINI_API_KEY|GOOGLE_API_KEY|ELEVENLABS_.*|DEEPGRAM_.*|REPLICATE_.*|STRIPE_KEY|OP_SERVICE_ACCOUNT_TOKEN|CLOUDFLARE_.*TOKEN|YAKS_TOKEN)$/

/// keys(['PATH', 'OPENAI_API_KEY', 'OP_SERVICE_ACCOUNT_TOKEN']) -> ['OPENAI_API_KEY', 'OP_SERVICE_ACCOUNT_TOKEN']
/** The names among `names` that hold an outside credential. */
export let keys = (names: string[]): string[] =>
  names.filter((n) => KEYS.test(n))

let refusal = (url: string | URL) =>
  new TypeError(
    `A test reached ${
      new URL(url).host
    }. Tests never call outside services: hand the code a fake fetch or a mock model.`,
  )

type Scope = {
  fetch: typeof fetch
  WebSocket: typeof WebSocket
}

/** Shut `scope`'s doors to the outside: its fetch and WebSocket refuse every
 * host but those {@link near} allows. Answers what puts them back. */
export let offline = (scope: Scope = globalThis): () => void => {
  let { fetch: send, WebSocket: Socket } = scope
  scope.fetch = (input, init) => {
    let url = input instanceof Request ? input.url : input
    return near(url) ? send(input, init) : Promise.reject(refusal(url))
  }
  // A proxy rather than a subclass, so a socket a server upgrades is still
  // `instanceof WebSocket`.
  scope.WebSocket = new Proxy(Socket, {
    construct: (target, args, newTarget) => {
      if (!near(args[0])) throw refusal(args[0])
      return Reflect.construct(target, args, newTarget)
    },
  })
  return () => {
    scope.fetch = send
    scope.WebSocket = Socket
  }
}
