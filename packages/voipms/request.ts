// The voip.ms HTTP boundary. Number tools give each exchange a deadline.
import { AttemptFailure } from '@yaks/outside'
import { type Clock, system } from '@yaks/fp'
import { Unsent } from '@yaks/host/senders'
import type { Observe } from '@yaks/outside'
import { Blocked, Denied, exchange, Quiet, quiet } from '@yaks/phone'

/** voip.ms as data: its API, how long a text may be, and the statuses that
 * mean a text will not go, in a person's words. */
export let VOIPMS = {
  api: 'https://voip.ms/api/v1/rest.php',
  /** the most characters `sendSMS` takes; a longer text goes as `sendMMS` */
  sms: 160,
  /** the most characters `sendMMS` takes */
  mms: 2048,
  /** the variables its SMS URL callback fills in, as a query a host appends
   * to its own address. Its {TIMESTAMP} names no time zone, so a text is
   * kept as arriving when the callback came. None names a text's pictures,
   * which `getMediaMMS` gives by its {ID}. */
  callback: 'id={ID}&from={FROM}&to={TO}&message={MESSAGE}',
  /** the server a number bought here rings, by voip.ms's number for it:
   * Chicago */
  pop: '7',
  /** a number bought here pays by the minute its calls take, voip.ms's
   * cheaper monthly price */
  billing: '1',
  blocked: {
    limit_reached:
      'This line has used its 100 texts for today. Send it again tomorrow.',
    sms_toolong:
      'The text is longer than the carrier takes (2,048 characters).',
    invalid_dst:
      'This number cannot get texts. It may be a landline or mistyped; check it in the directory.',
  } as Record<string, string>,
  denied: {
    ip_not_enabled:
      'voip.ms refused the address yaks.app calls from. On voip.ms, open Main Menu, then SOAP & REST/JSON API, enter 0.0.0.0 under Enable IP Addresses and save.',
    invalid_credentials:
      'voip.ms refused the username or API password. The username is the email you sign in to voip.ms with; the API password is the one set on its SOAP & REST/JSON API page.',
    missing_credentials: 'voip.ms needs the username and the API password.',
    api_not_enabled:
      'The voip.ms API is not enabled. On voip.ms, open Main Menu, then SOAP & REST/JSON API, and enable it.',
  } as Record<string, string>,
}

/** How a voip.ms sender is made. */
export type Voipms = {
  /** the email the account signs in with */
  user: string
  /** the API password, set on its SOAP & REST/JSON API page */
  key: string
  /** the number texts go from, in E.164 form; absent, the account's first
   * number that texts */
  number?: string
  /** the API's address (default {@link VOIPMS}.api) */
  api?: string
  /** the only methods this client may ask for; none is any, which only
   * the numbers our own account sells are reached with (./mod.ts
   * `numbers`) */
  methods?: string[]
  fetch?: typeof fetch
  /** hears how voip.ms answers (@yaks/outside) */
  observe?: Observe
}

export type Said = Record<string, unknown> & {
  status?: string
  message?: string
}
export type Params = Record<string, string>
export type Call = (method: string, params?: Params) => Promise<Said>

// voip.ms often takes five to eight seconds to answer a read, and a slow one
// is no faster asked again, so the first asking may take the whole of this.
let CALL = 15_000

// It is slow for an hour or two most days, which the next pass rides out.
let LASTING = 6 * 60 * 60_000

/** The voip.ms methods that may be asked twice: those that read, and the
 * settings that say the whole of what they set (`setSubAccount` is sent
 * every field the account has). Any other may have acted
 * however its first asking ended, so it is never asked again. */
export let REPEATABLE =
  /^(get|search)[A-Z]|^(setSMS|setDIDRouting|setSubAccount)$/

/** `error` as a fetch threw it, without `url`'s query: voip.ms takes the
 * account's username and API password only there, and a fetch that fails to
 * send (DNS, TLS, a reset) names its whole URL in its message, which an
 * observer and the tracker keep. One that names none is given back as is. */
export let unsigned = (error: unknown, url: URL): unknown => {
  if (!(error instanceof Error)) return error
  let said = [
    error.message,
    String(error.stack ?? ''),
    String(error.cause ?? ''),
  ]
  if (!said.some((s) => s.includes(url.search) || /api_password=/.test(s))) {
    return error
  }
  let message = error.message.split(url.search).join('')
    .replace(/([?&])api_(username|password)=[^&\s)]*/g, '$1api_$2=…')
  let bare = error instanceof TypeError
    ? new TypeError(message)
    : new Error(message)
  bare.name = error.name
  return bare
}

/**
 * voip.ms's API, called as the account: each method a GET carrying its
 * username and API password, its answer's status read the same way for all.
 * Given `methods`, any other is never sent. Each call ends by `by` and within
 * {@link CALL}. A {@link REPEATABLE} method voip.ms fails quickly (a 5xx,
 * unreachable, no status) is asked once more in what is left of that time,
 * unless `once`. One it never answers is `Unanswered` (@yaks/phone).
 */
export let client = (
  { user, key, api = VOIPMS.api, methods, fetch: given, observe }: Omit<
    Voipms,
    'number'
  >,
  clock: Clock = system,
  by = Infinity,
  once = false,
): Call =>
async (method, params = {}) => {
  if (methods && !methods.includes(method)) {
    throw new Error(`This voip.ms account cannot ask for ${method}`)
  }
  let url = new URL(api)
  for (
    let [k, v] of Object.entries({
      api_username: user,
      api_password: key,
      method,
      ...params,
    })
  ) url.searchParams.set(k, v)
  let left = Math.min(CALL, by - clock.now())
  if (left <= 0) {
    throw new Unsent(`voip.ms did not answer ${method} in time`)
  }
  let said = await exchange(
    {
      service: 'voip.ms',
      name: method,
      replay: {
        kind: !once && REPEATABLE.test(method) ? 'idempotent' : 'never',
      },
      attempts: 2,
      totalTimeout: left,
      reportAfter: LASTING,
    },
    async (signal) => {
      // The global fetch as it is at the call, not as it was when this was made.
      let response: Response
      try {
        response = await (given ?? globalThis.fetch)(url, {
          headers: { accept: 'application/json' },
          signal,
        })
      } catch (error) {
        throw unsigned(error, url)
      }
      let code = response.status
      if (quiet(code)) {
        await response.body?.cancel()
        throw new AttemptFailure({
          error: new Quiet(
            `voip.ms is not answering right now (${code} to ${method})`,
            code == 429,
          ),
          response: response,
        })
      }
      let body = await response.text()
      let said: Said = {}
      try {
        let parsed = JSON.parse(body)
        if (parsed && typeof parsed == 'object') said = parsed
      } catch {
        // Not voip.ms's API answering: read below as an answer with no status.
      }
      // voip.ms at times answers 200 with no status at all: an empty or
      // cut-off body, or a page that is not its API's. It said nothing of the
      // method, which may have acted.
      if (!said.status) {
        throw new Quiet(
          `voip.ms answered ${method} with no status (${code}${
            body.trim() ? `: ${body.trim().slice(0, 120)}` : ', empty'
          })`,
        )
      }
      return said
    },
    { clock, observe },
  )
  let status = String(said.status)
  if (status == 'success') return said
  if (VOIPMS.blocked[status]) {
    throw new Blocked(VOIPMS.blocked[status], status)
  }
  if (VOIPMS.denied[status]) throw new Denied(VOIPMS.denied[status], status)
  throw new Error(
    `voip.ms answered ${status} to ${method}: ${
      said.message ?? 'no reason given'
    }`,
  )
}
