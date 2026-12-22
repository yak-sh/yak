// Credentials taken out of text before it is kept or shown. It imports
// nothing, so a page can load it.

/**
 * A credential's shape, redacted: a bearer or basic header, a vendor key, a
 * JWT, an AWS key id, or a `key: value` assignment naming a secret. Ordinary
 * output, code and prose pass through.
 *
 * ```ts
 * import { scrub } from '@yaks/session'
 * import { assertEquals } from '@std/assert'
 *
 * assertEquals(scrub('curl -H "Authorization: Bearer abc.def"'), 'curl -H "Authorization: [redacted]"')
 * assertEquals(scrub('token=ghp_0123456789abcdef'), 'token=[redacted]')
 * assertEquals(scrub('ls -la'), 'ls -la')
 * assertEquals(scrub('value: yak_secret_example'), 'value: [set]')
 * ```
 */
export let scrub = (s: string): string =>
  s
    .replace(/\byak_secret_[A-Za-z0-9_-]+/g, '[set]')
    .replace(/\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, '[redacted]')
    .replace(
      /\b(?:sk|sk-ant|sess|pk|rk|ghp|gho|ghs|ghu|ghr|xox[baprs])[-_][A-Za-z0-9_-]{8,}/gi,
      '[redacted]',
    )
    .replace(
      /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g,
      '[redacted]',
    )
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[redacted]')
    .replace(
      /((?:api[_-]?key|secret|password|passwd|token|authorization)["']?\s*[:=]\s*)(?!\[redacted\])(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '$1[redacted]',
    )
