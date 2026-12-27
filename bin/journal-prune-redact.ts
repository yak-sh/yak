// T-11489. Take credentials out of a recorded value before it is archived, and
// keep the rest of it. It errs toward taking too much: `token: string` in a
// script loses `string`. A vault handle or sentinel opens nothing, so it stays.

export let MARK = '[redacted]'

export type Kinds = Record<string, number>

let handle = String.raw`yak_(?:secret|sentinel)_[A-Za-z0-9_-]+`
// A match starts a word, also after an escape still spelled out (`\n`).
let start = String.raw`(?<![A-Za-z0-9_-]|(?<!\\)\\)|(?<=\\[nrt])`
let naming = String
  .raw`(?:(?:api|access|private|secret)[_-]?key|secret|password|passwd|token|authorization)`

let any = (source: string, flags = 'g') =>
  new RegExp(`${handle}|(?:${start})(?:${source})`, flags)

// In order: an assignment comes last, or `Authorization: Bearer x` would lose
// the word `Bearer` and keep `x`.
let shapes: [string, RegExp][] = [
  [
    'private_key',
    /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g,
  ],
  ['jwt', any(String.raw`eyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]*`)],
  [
    'provider_key',
    any(
      String
        .raw`(?:sk|sess|pk|rk|gh[opsur]|github_pat|glpat|xox[a-z]|xapp|cf[au]t|npm|whsec)[-_][\w-]{8,}|AIza[\w-]{30,}|(?:AKIA|ASIA)[0-9A-Z]{16}`,
      'gi',
    ),
  ],
  ['bearer', /\b(?:bearer|basic)\s+([\w.~+/=-]+)/gi],
]
let assignment = new RegExp(
  `(${naming}[\\\\"'\`]*\\s*[:=]+>?\\s*)` +
    '(?:(\\\\*["\'`])(.{1,4000}?)\\2|([\\\\"\'`]*)' +
    '((?:(?:bearer|basic|token|key)\\s+)?[^\\s,;"\'`&]+))',
  'gi',
)
let flag = new RegExp(
  `(--[a-z-]*${naming}\\s+["']?)([^\\s"'\`-][^\\s"'\`]*)`,
  'gi',
)

let safe = new RegExp(
  `^(?:(?:bearer|basic|token|key)\\s+)?(?:\\[redacted\\]|${handle})\\W*$`,
  'i',
)
let named = new RegExp(`${naming}$`, 'i')
let whole = new RegExp(`^${handle}$`)

// Most values hold none of these words, and are passed over by this alone.
let cue =
  /bearer|basic\s|private key|eyJ|(?:sk|sess|pk|rk|gh[opsur]|github_pat|glpat|xox[a-z]|xapp|cf[au]t|npm|whsec)[-_]|AIza|AKIA|ASIA|key|secret|passw|token|authorization/i

let words = (s: string, take: (kind: string) => string): string => {
  if (!cue.test(s)) return s
  for (let [kind, shape] of shapes) {
    s = s.replace(
      shape,
      (m, value) =>
        whole.test(m) || (kind == 'bearer' && whole.test(value))
          ? m
          : take(kind),
    )
  }
  return s
    .replace(
      assignment,
      (m, before, quote, quoted, open, bare) =>
        safe.test(quoted ?? bare)
          ? m
          : quote
          ? before + quote + take('assignment') + quote
          : before + open + take('assignment'),
    )
    .replace(
      flag,
      (m, before, value) => safe.test(value) ? m : before + take('assignment'),
    )
}

// `secret` says the value sits under a key that names a secret.
let walk = (
  v: unknown,
  take: (kind: string) => string,
  secret = false,
): unknown => {
  if (typeof v == 'string') {
    if (secret && v && !safe.test(v)) return take('assignment')
    if (/^\s*[{[]/.test(v) && cue.test(v)) {
      let inner: unknown
      try {
        inner = JSON.parse(v)
      } catch {
        return words(v, take)
      }
      let count = 0
      let out = walk(inner, (kind) => (count++, take(kind)))
      return count ? JSON.stringify(out) : v
    }
    return words(v, take)
  }
  if (typeof v == 'number' && secret) return take('assignment')
  if (Array.isArray(v)) return v.map((x) => walk(x, take, secret))
  if (!v || typeof v != 'object') return v
  return Object.fromEntries(
    Object.entries(v).map(([key, x]) => {
      // `secret: {name, value}` holds its secret in `value`.
      let nested = !!x && typeof x == 'object' && !Array.isArray(x)
      let inside = named.test(key) || (secret && key == 'value')
      return [
        words(key, take),
        nested && inside
          ? Object.fromEntries(
            Object.entries(x as Record<string, unknown>).map(([k, y]) => [
              words(k, take),
              walk(y, take, k == 'value' || named.test(k)),
            ]),
          )
          : walk(x, take, inside),
      ]
    }),
  )
}

/** A recorded JSON value without its credentials, and how many went, by kind.
 * One that held none comes back exactly as it was. */
export let redact = (value: string): { value: string; kinds: Kinds } => {
  let kinds: Kinds = {}
  if (!cue.test(value)) return { value, kinds }
  let take = (kind: string) => {
    kinds[kind] = (kinds[kind] ?? 0) + 1
    return MARK
  }
  let read: unknown
  try {
    read = JSON.parse(value)
  } catch {
    return { value: words(value, take), kinds }
  }
  let out = walk(read, take)
  return {
    value: Object.keys(kinds).length ? JSON.stringify(out) : value,
    kinds,
  }
}
