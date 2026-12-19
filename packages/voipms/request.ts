// The voip.ms HTTP boundary. Number tools give each exchange a deadline.
import type { Clock } from '@yaks/fp'
import { Unsent } from '@yaks/host/senders'
import { Blocked, Denied } from '@yaks/phone'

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
      'voip.ms allows 100 texts a day from this line, and today’s are spent. Send it again tomorrow.',
    sms_toolong: 'The text is longer than voip.ms carries (2,048 characters).',
    invalid_dst:
      'voip.ms says this number cannot get texts. It may be a landline or mistyped; check it in the directory.',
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
}

export type Said = Record<string, unknown> & {
  status?: string
  message?: string
}
export type Params = Record<string, string>
export type Call = (method: string, params?: Params) => Promise<Said>

// voip.ms's API, called as the account: each method a GET carrying its
// username and API password, its answer's status read the same way for all.
// Given `methods`, any other is never sent.
export let requester = (
  { user, key, api = VOIPMS.api, methods, fetch: given }: Omit<
    Voipms,
    'number'
  >,
) =>
async (
  method: string,
  params: Params = {},
  signal?: AbortSignal,
): Promise<Said> => {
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
  let response
  try {
    // The global fetch as it is at the call, not as it was when this was made.
    response = await (given ?? globalThis.fetch)(url, {
      headers: { accept: 'application/json' },
      signal,
    })
  } catch {
    signal?.throwIfAborted()
    throw new Unsent(`voip.ms could not be reached for ${method}`)
  }
  if (response.status >= 500 || response.status == 429) {
    await response.body?.cancel()
    throw new Unsent(
      `voip.ms is not answering right now (${response.status} to ${method})` +
        (signal ? '' : '; yaks.app will try again'),
      30_000,
    )
  }
  let body = await response.text().catch(() => {
    signal?.throwIfAborted()
    return ''
  })
  let said: Said = {}
  try {
    let parsed = JSON.parse(body)
    if (parsed && typeof parsed == 'object') said = parsed
  } catch {
    // Not voip.ms's API answering: read below as an answer with no status.
  }
  let status = String(said.status ?? '')
  if (status == 'success') return said
  // voip.ms at times answers 200 with no status at all: an empty or cut-off
  // body, or a page that is not its API's. It said nothing of the method, so a
  // read is asked again later, as when it is slow; a method that acts may
  // have acted, so it is never handed over again (an Error, below).
  if (!status && REPEATABLE.test(method)) {
    throw new Unsent(
      `voip.ms answered ${method} with no status (${response.status}${
        body.trim() ? `: ${body.trim().slice(0, 120)}` : ', empty'
      })` + (signal ? '' : '; yaks.app will try again'),
      30_000,
    )
  }
  if (VOIPMS.blocked[status]) {
    throw new Blocked(VOIPMS.blocked[status], status)
  }
  if (VOIPMS.denied[status]) throw new Denied(VOIPMS.denied[status], status)
  throw new Error(
    `voip.ms answered ${status || response.status} to ${method}: ${
      said.message ?? 'no reason given'
    }`,
  )
}

let CALL = 15_000

/** A voip.ms method not answered in time: as every slow answer, `Unsent`,
 * asked again later, though one that acts may have acted all the same. */
export class TimedOut extends Unsent {
  constructor(method: string) {
    super(`voip.ms did not answer ${method} in time`)
  }
}

/** The voip.ms methods that may be asked twice: those that read, and the
 * settings that say the whole of what they set (`setSubAccount` is sent
 * every field the account has). Any other may have acted
 * however its first asking ended, so it is never asked again. */
export let REPEATABLE =
  /^(get|search)[A-Z]|^(setSMS|setDIDRouting|setSubAccount)$/

/**
 * Every voip.ms call, under one policy: each asking ends by `by` and within
 * {@link CALL}, the whole of which the first asking may take: voip.ms
 * often takes five to eight seconds to answer a read, and a slow one is no
 * faster asked again. A {@link REPEATABLE} method it fails quickly (a 5xx,
 * unreachable, no status) is asked once more in what is left of that time.
 * A slow answer is always `Unsent`, for the caller to ask again later. A
 * caller can also ask for a single attempt.
 */
export let bounded = (
  request: ReturnType<typeof requester>,
  time: Clock,
  by = Infinity,
  retry = true,
): Call =>
async (method, params) => {
  let once = async (until: number) => {
    let ms = until - time.now()
    if (ms <= 0) throw new TimedOut(method)
    let stop = new AbortController()
    let cancel = time.after(ms, () => stop.abort(new TimedOut(method)))
    try {
      return await request(method, params, stop.signal)
    } finally {
      cancel()
    }
  }
  let until = Math.min(by, time.now() + CALL)
  if (!retry || !REPEATABLE.test(method)) return await once(until)
  let slow = (e: unknown) => e instanceof Unsent
  try {
    return await once(until)
  } catch (error) {
    if (!slow(error)) throw error
    return await once(until).catch((again) => {
      if (!slow(again)) throw again
      // How the last asking ended, where time running out did not end it: a
      // 403 voip.ms answers at once is a refusal, not slowness.
      let how = again instanceof TimedOut ? '' : ` (${again.message})`
      throw new Unsent(`voip.ms is slow to answer ${method} right now${how}`)
    })
  }
}
