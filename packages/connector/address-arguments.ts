// Names and former addresses accepted by the app and space tools.
import { refuse, text } from '@yaks/tools/arguments'
import {
  ADDRESS_RESERVED as RESERVED,
  folded,
  SLUG,
  TITLE,
  unspaced,
} from '@yaks/platform/names'

export let slug = (v: unknown, what: string): string => {
  let s = text(v, what)
  if (!SLUG.test(s)) {
    throw refuse('arguments', `${what}: not a slug (a-z, 0-9, -)`)
  }
  return s
}

// A slug about to become an address, which may not be one the platform keeps
// for itself (directory.ts `RESERVED`).
let unreserved = (
  s: string,
  what: string,
  kept: boolean = RESERVED.has(s),
): string => {
  if (kept) {
    throw refuse(
      'conflict',
      `${what}: ${s} is kept for yaks.app itself, so that nobody reads an ` +
        'address as the platform speaking. Choose another.',
    )
  }
  return s
}

export let fresh = (v: unknown, what: string): string =>
  unreserved(slug(v, what), what)
// A space's, which no address the apex serves a page at may be either, since
// a space's own is `yaks.app/<space>` (directory.ts `unspaced`).
export let freshSpace = (v: unknown, what: string): string => {
  let s = slug(v, what)
  return unreserved(s, what, unspaced(s))
}

// A space's or an app's title: folded to one line, and refused over the cap
// with the number rather than cut, so the person's name is never half kept
// (directory.ts `folded`, T-37885).
export let titled = (v: unknown): string => {
  let s = folded(text(v, 'title'))
  let n = Array.from(s).length
  if (n > TITLE) {
    throw refuse(
      'arguments',
      `title: ${n} characters — ${TITLE} at most. A title is the app's or ` +
        "the space's name; what it is for belongs in its files.",
    )
  }
  return s
}

/** Whether an address is one this row has actually left. A refusal rather than
 * a shrug, because forgetting an address is the one thing here that breaks a
 * link somebody holds, and doing it to the wrong name is not a thing to guess
 * at. */
export let forgotten = (
  live: string,
  had: string[],
  drop: string,
): void => {
  if (drop == live) {
    throw refuse(
      'conflict',
      `${drop} is where it IS — move it first, and the address it leaves is ` +
        'the one there is to forget',
    )
  }
  if (!had.includes(drop)) {
    throw refuse(
      'missing',
      `${live} does not answer at ${drop}${
        had.length ? ` — it answers at ${had.join(', ')}` : ' any more'
      }`,
    )
  }
}

/** What forgetting an address costs, said in what stops working. The whole
 * answer a person needs: the links are the thing they cannot get back. */
export let lost = (address: string) =>
  `${address} stops redirecting and is free for anyone to take, so a link ` +
  'or a letter still aimed there now finds nothing'
