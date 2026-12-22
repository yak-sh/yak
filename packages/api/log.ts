/**
 * The write log: a host's keyed writes and their receipts, and the input it
 * could not commit yet, kept beside its graph in the storage's write log
 * (@yaks/sql `WriteLog`).
 *
 * - A live keyed request commits its mutation and receipt in one graph
 *   transaction ({@link landing}). Successful input needs no earlier pending
 *   or running row: the caller holds it until acknowledged, and a resend after
 *   a reset either finds the exact committed answer or applies an uncommitted
 *   mutation.
 * - Input that cannot commit is kept with its headers and body, so a host that
 *   is stopped (its row ceiling's window), cannot start, or cannot apply it
 *   recovers without asking the caller to send it again. Pending writes replay
 *   oldest first, one replay at a time (`./receipts.ts` `door`), each live
 *   caller answered as its write lands. Failed writes wait for another incarnation;
 *   interrupted and legacy unreviewed attempts need explicit review. Reviewed
 *   retries keep their input and complete outcome forever.
 * - Every keyed write is kept under its writer's name for its key
 *   ({@link receiptKey}), whichever door it came in at. Ordinary receipts
 *   expire after the resend window; browser outbox receipts and held input
 *   never expire.
 *
 * The log belongs to no vocabulary or app migration. Its place beside the
 * graph, on its connection, makes the receipt and the mutation atomic even
 * when the graph above storage cannot stand. A Store keeps its batches here, a
 * space's Builder the lines a person said while it could not answer them, and
 * every door of @yaks/api its keyed writes' receipts (`./receipts.ts`
 * `received`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { open } from '@yaks/sqlite/db'
 * import { writeLog } from '@yaks/sqlite/writes'
 * import { keep, replayed } from './log.ts'
 * let log = writeLog(open(':memory:'))
 * log.raise()
 * let sent = new Request('http://store/apply', { method: 'POST', body: '[]' })
 * let seq = keep(log, sent, '[]')
 * equal([log.next()?.seq, await replayed(log.next()!).text()], [seq, '[]'])
 * log.done(seq)
 * equal(log.next(), null)
 * ```
 *
 * @module
 */
import { type Actor, type Bundle, sha256, token } from '@yaks/graph'
import { composed } from '@yaks/graph/bundle'
import { derivedEid } from '@yaks/graph/identity'
import { Refused } from '@yaks/graph/errors'
import { fromBase64, toBase64 } from '@yaks/fp'
import { DURABLE, type Kept, RECEIPT, type WriteLog } from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { BINARY, decode, stringify, unpack } from '@yaks/vocab/wire'
import { poured, writeBytes } from './body.ts'
import { IDEMPOTENCY } from './headers.ts'

export { IDEMPOTENCY }
export type { Kept }

// ---- a body as the log keeps it ---------------------------------------------

// A binary apply is kept undecoded: decoding needs the words a store's start
// reads, and a write is kept before its store has started, while it may not
// and when it can't. The log holds the envelope as it came, in base64 beside
// the headers that say it is binary, and its store decodes it as it lands.
/** Whether headers say their body is a binary envelope. */
export let binaryHeaders = (headers: Headers): boolean =>
  headers.get('content-type')?.split(';')[0].trim() == BINARY

/** A write's body as the log keeps it, and its bundles as it says them before
 * any decoding, which is what a secret is looked for in. A JSON body is its
 * text, both times; a binary one is its envelope in base64, and the
 * envelope's header with its references. An envelope that can't be read is
 * refused here, while its caller still holds it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { binary, BINARY } from '@yaks/vocab/wire'
 * import { opened, taken } from './log.ts'
 * let raw = binary([{ entity: { eid: 'a' }, photo: { bytes: Uint8Array.of(7) } }])
 * let sent = (body: BodyInit, type = BINARY) =>
 *   new Request('http://store/apply', { method: 'POST', headers: { 'content-type': type }, body })
 * let { body, told } = await taken(sent(raw))
 * equal(told, '[{"entity":{"eid":"a"},"photo":{"bytes":{"$bytes":0,"length":1}}}]')
 * equal(opened(new Headers({ 'content-type': BINARY }), body), raw)
 * equal(await taken(sent('[]', 'application/json')), { body: '[]', told: '[]' })
 * equal(opened(new Headers(), '[]'), '[]')
 * ```
 */
export let taken = async (
  request: Request,
): Promise<{ body: string; told: string }> => {
  let raw = await writeBytes(request)
  if (!binaryHeaders(request.headers)) {
    let body = new TextDecoder().decode(raw)
    return { body, told: body }
  }
  return { body: toBase64(raw), told: JSON.stringify(unpack(raw).value) }
}

/** A kept body as it was sent: the envelope of a binary one (`taken`), the
 * text of any other. */
export let opened = (
  headers: Headers,
  body: string,
): string | Uint8Array<ArrayBuffer> =>
  binaryHeaders(headers) ? fromBase64(body) : body

/** What a kept body says once its words are known: a binary one's envelope
 * decoded in them, as a JSON one's base64 values are. Only declared binary
 * properties interpret payload references.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { loadVocab } from '@yaks/vocab'
 * import { binary, BINARY } from '@yaks/vocab/wire'
 * import { decoded, taken } from './log.ts'
 * let vocab = loadVocab({ $defs: { photo: { component: true, type: 'object',
 *   properties: { bytes: { type: 'string', contentEncoding: 'base64' } } } } })
 * let bundle = { entity: { eid: 'a' }, photo: { bytes: Uint8Array.of(7) } }
 * let { body } = await taken(new Request('http://store/apply', {
 *   method: 'POST', headers: { 'content-type': BINARY }, body: binary([bundle]),
 * }))
 * equal(decoded(vocab, new Headers({ 'content-type': BINARY }), body), [bundle])
 * equal(decoded(vocab, new Headers(), '[{"photo":{"bytes":{"$bytes":"Bw==","encoding":"base64"}}}]'),
 *   [{ photo: { bytes: Uint8Array.of(7) } }])
 * ```
 */
export let decoded = (
  vocab: Pick<Vocab, 'def'>,
  headers: Headers,
  body: string,
): unknown => {
  if (!binaryHeaders(headers)) return decode(vocab, JSON.parse(body))
  let packed = unpack(fromBase64(body))
  return decode(vocab, packed.value, packed.payload)
}

// ---- the log ----------------------------------------------------------------

// How long an applied write keeps its answer for a resend. The kernel resends
// within half a minute (@yaks/durable-object `backoff`), so this is room to
// spare.
let WINDOW = 10 * 60_000

/** Browser outbox intents need the same answer even after hours offline. */
export let durable = (key: string | null): boolean =>
  key?.startsWith(DURABLE) ?? false

/** Kept writes, with the body only when one is named for inspection. */
export let writes = (
  log: WriteLog,
  seq?: number,
  recent = false,
): Record<string, unknown>[] =>
  log.list(seq, recent).map(({ headers, ...r }) => ({
    ...r,
    kernel: new Headers(JSON.parse(headers)).get('x-yak-kernel') == '1',
    ...(seq != null && r.answer == null && r.state == 'applied'
      ? { answer: log.outcome(seq) }
      : {}),
  }))

/** Whether a request is a write the log keeps: a batch to apply. A dry run
 * (`?check=1`) writes nothing. */
export let logged = (req: Request): boolean => {
  let url = new URL(req.url)
  return req.method == 'POST' && url.pathname == '/apply' &&
    !url.searchParams.has('check') && !poured(req)
}

// A Durable Object's SQLite holds at most 2 MB in one row. A bigger body —
// an NDJSON import, which the caller holds as a file and is answered line by
// line — is applied as it comes, without a place in the log.
export let ROOM = 1_900_000

/** Whether a body fits in the log. */
export let fits = (body: string): boolean =>
  body.length * 3 <= ROOM || new TextEncoder().encode(body).length <= ROOM

// A write is stamped, and its receipts expire, on the clock of the host that
// keeps the log; unset, the runtime's.
let stamp = (now: () => number) => new Date(now()).toISOString()

/** Keep one write that cannot commit now; its place in the replay log. */
export let keep = (
  log: WriteLog,
  req: Request,
  body: string,
  now: () => number = Date.now,
): number => {
  log.expire(now(), WINDOW)
  return log.add({
    at: stamp(now),
    headers: JSON.stringify([...req.headers]),
    body,
    key: req.headers.get(IDEMPOTENCY),
    search: new URL(req.url).search,
  }, true)
}

// Internal evidence binds both the routed bytes and the original spanning intent.
// Recompute at the host's door: a caller-supplied digest is never evidence.
export let INTENT = 'x-yak-outbox-intent'

let FINGERPRINT = 'x-yak-outbox-fingerprint'

export let fingerprinted = (request: Request, body: string): Request => {
  if (!durable(request.headers.get(IDEMPOTENCY))) return request
  let headers = new Headers(request.headers)
  headers.set(
    FINGERPRINT,
    sha256(JSON.stringify([
      body,
      headers.get(INTENT),
      headers.get('x-yak-person'),
    ])),
  )
  return new Request(request, { headers, body: opened(headers, body) })
}

/**
 * The key the log keeps a write under: its writer's and its sender's key as
 * one name, so one writer's key never reads another's receipt. An outbox
 * key's name is an outbox key too, kept for good ({@link durable}); any
 * other expires after the resend window.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { durable, receiptKey } from './log.ts'
 * let ada = { by: 'ada' }
 * equal(receiptKey(ada, 'k') == receiptKey({ by: 'bob' }, 'k'), false)
 * equal(receiptKey(ada, 'k') == receiptKey(ada, 'k'), true)
 * equal([durable(receiptKey(ada, 'outbox:k')), durable(receiptKey(ada, 'k'))],
 *   [true, false])
 * ```
 */
export let receiptKey = (writer: Actor | null, key: string): string => {
  let id = derivedEid(
    `api receipt|${token([writer?.by ?? null, writer?.via ?? null, key])}`,
  )
  return `${durable(key) ? DURABLE : ''}${RECEIPT}${id}`
}

/** A request with its key named by its writer ({@link receiptKey}), as the
 * log keeps it; one with no key as it is. Its body is taken along unread. */
export let owned = (request: Request, writer: Actor | null): Request => {
  let key = request.headers.get(IDEMPOTENCY)
  if (!key) return request
  let headers = new Headers(request.headers)
  headers.set(IDEMPOTENCY, receiptKey(writer, key))
  return new Request(request, { headers })
}

/**
 * Every key the log holds as its sender said it, named by its writer
 * ({@link receiptKey}), in its column and in the headers its write is
 * replayed with: a log kept by code that took a key as it came. `writer` says
 * who sent each, from its request's headers. How many it named; a log named
 * already costs one look at the key's index.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { open } from '@yaks/sqlite/db'
 * import { writeLog } from '@yaks/sqlite/writes'
 * import { first, keep, receiptKey, rekey } from './log.ts'
 * let log = writeLog(open(':memory:'))
 * log.raise()
 * let sent = new Request('http://store/apply', {
 *   method: 'POST', headers: { 'idempotency-key': 'k', 'x-by': 'ada' },
 * })
 * keep(log, sent, '[]')
 * let writer = (r: Request) => ({ by: r.headers.get('x-by')! })
 * equal([rekey(log, writer), rekey(log, writer)], [1, 0])
 * equal(first(log, receiptKey({ by: 'ada' }, 'k'))?.seq, 1)
 * ```
 */
export let rekey = (
  log: WriteLog,
  writer: (request: Request) => Actor | null,
): number => {
  let rows = log.unnamed()
  for (let row of rows) {
    let headers = new Headers(JSON.parse(row.headers))
    let key = receiptKey(
      writer(new Request('http://log/', { headers })),
      row.key,
    )
    headers.set(IDEMPOTENCY, key)
    log.rename(row.seq, key, JSON.stringify([...headers]))
  }
  return rows.length
}

/** The request a door that names its writes itself keeps a receipt under
 * (`./receipts.ts` `received`): its `key` for the write ({@link
 * receiptKey}), bound to the body `digest` names. */
export let named = (key: string, digest: string): Request =>
  new Request('http://receipt/apply', {
    method: 'POST',
    headers: { [IDEMPOTENCY]: key, [FINGERPRINT]: digest },
  })

/** A write the log already holds under an idempotency key. */
export type Sent = {
  seq: number
  state: string
  why: string
  answer: string
  audit: boolean
}

/** The write a key was first sent with, if the log holds it. */
export let first = (
  log: WriteLog,
  key: string,
  request?: Request,
): Sent | null => {
  let row = log.found(key, durable(key) && !!request)
  if (!row) return null
  if (row.headers != null && request) {
    let before = new Headers(JSON.parse(row.headers))
    let digest = request.headers.get(FINGERPRINT)
    if (!digest || before.get(FINGERPRINT) != digest) {
      throw new Refused('outbox key was already used for a different intent')
    }
  }
  return {
    seq: row.seq,
    state: row.state,
    why: row.why ?? '',
    answer: row.state == 'applied' && row.answer == null
      ? log.outcome(row.seq)
      : row.answer ?? '[]',
    audit: row.audit,
  }
}

/** Cached acceptance after the caller has checked current write authority.
 * Durable requests must have been fingerprinted from their body at the door. */
export let remembered = (
  log: WriteLog,
  key: string,
  request: Request,
): Response | null => {
  let was = first(log, key, request)
  return was?.state == 'applied'
    ? new Response(was.answer, {
      headers: { 'content-type': 'application/json' },
    })
    : null
}

/** A successful live request has no earlier log row. The graph commit hook
 * inserts its receipt in the same transaction as the mutation. With no receipt
 * there is no committed mutation; the caller still holds its unacknowledged
 * input and may resend after a reset. */
export type Receipt = { request: Request }

export let received = (
  log: WriteLog,
  receipt: Receipt,
  answer: () => Bundle[],
  now: () => number = Date.now,
) => {
  let key = receipt.request.headers.get(IDEMPOTENCY)
  if (!key) return
  log.expire(now(), WINDOW)
  let text = stringify(composed(answer()))
  let whole = fits(text)
  // Its sequence number is asked back only for an answer kept in parts.
  let seq = log.add({
    at: stamp(now),
    headers: JSON.stringify([...receipt.request.headers]),
    body: '',
    key,
    applied: { answer: whole ? text : null },
  }, !whole)
  if (!whole) log.part(seq, text)
}

type RetainedWrite = {
  seq: number
  state: string
  body: string
  binary: boolean
  answer: string | null
  chunked: boolean
}

/** Walk the persisted input and outcome of writes without replaying them. */
export let retainedWrites = (
  log: WriteLog,
  after: number,
  limit: number,
): RetainedWrite[] =>
  log.stored(after, limit).map(({ headers, answer, ...r }) => {
    let chunked = answer == null && r.state == 'applied'
    return {
      ...r,
      binary: binaryHeaders(new Headers(JSON.parse(headers))),
      answer: chunked ? log.outcome(r.seq) : answer,
      chunked,
    }
  })

/** Rewrite an unchanged receipt inside the caller's transaction. */
export let rewriteWrite = (
  log: WriteLog,
  was: RetainedWrite,
  body: string,
  answer: string | null,
): boolean => {
  let written = log.rewrite(was, body, was.chunked ? null : answer)
  if (written && was.chunked && answer != null && answer != was.answer) {
    log.unpart(was.seq)
    log.part(was.seq, answer)
  }
  return written
}

/** A committed write, in its batch's own transaction: out of the log, or,
 * sent with a key, kept as `applied` with its answer for a resend to be told.
 * The hook receives phase patches; compose them here to keep exactly what
 * `apply()` returns after the transaction. An audited retry keeps its original
 * body and full answer in chunks. Ordinary large answers use chunks too,
 * so every resend receives the complete canonical answer. */
export let landed = (
  log: WriteLog,
  seq: number,
  answer: () => Bundle[],
  now: () => number = Date.now,
): void => {
  let row = log.entry(seq)
  if (row?.key == null && !row?.audit) return log.done(seq)
  let text = stringify(composed(answer()))
  let parted = row.audit || !fits(text)
  if (parted) log.part(seq, text)
  log.applied(seq, {
    ...row.audit ? {} : { at: stamp(now), body: '' },
    answer: parted ? null : text,
  })
}

/** The request a kept write was, with the options it was sent with, to send
 * `at` its door again (a Store's `/apply` unless said): a binary one's
 * envelope as it came, which its apply door decodes ({@link decoded}). */
export let replayed = (k: Kept, at = 'http://store/apply'): Request => {
  let headers = new Headers(JSON.parse(k.headers))
  return new Request(at + (k.search ?? ''), {
    method: 'POST',
    headers,
    body: opened(headers, k.body),
  })
}

/** A constraint the batch broke — a unique name already taken, a required
 * column left empty — is the batch's own refusal, not the store failing, and
 * SQLite says which in its message. Left a 500, such a write would wait in
 * the log for code that can never apply it, and hold up every write behind
 * it. */
export let constrained = (e: unknown): unknown =>
  e instanceof Error && /constraint failed/i.test(e.message)
    ? new Refused(e.message)
    : e

/** What an answer said, in its own words. */
export let said = async (r: Response): Promise<string> => {
  let text = await r.text()
  try {
    return String(JSON.parse(text).message ?? text)
  } catch {
    return text
  }
}

/** A kept write, as the door that sent it hears it (meta.ts): not applied
 * yet, and not lost. The failure that held it back was reported where it
 * happened, so this is not a defect of its own (defects.ts `refused`). A
 * store that kept it while stopped says how long until it lands
 * (`retry.after`, in ms), which a door passes on as `retry-after`. */
export class Pending extends Error {
  retry?: { after: number }
  constructor(message: string, after = 0) {
    super(message)
    this.name = 'Pending'
    if (after > 0) this.retry = { after }
  }
}

/** What a caller is told when its write is kept but not yet applied. */
export let parked = (seq: number, why: string, review = false): Response =>
  Response.json({
    error: 'Pending',
    message: `${why} — the write is kept and ${
      review
        ? 'needs owner review before it can be retried'
        : 'will be applied when this app recovers'
    }; do not send it again`,
    pending: seq,
  }, { status: 202 })
