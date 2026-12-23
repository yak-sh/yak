// Names and address histories shared by the directory's readers and writers.
import {
  PLATFORM_SPACE,
  PLATFORM_STORE,
  RESERVED as KEPT,
  ROOT,
  SLUG,
} from './names.ts'
import type { Row } from './directory-row.ts'
import type { Space } from './directory-types.ts'

/** The payment provider's route prefix. */
export let PAYMENT_PREFIX: string = 'stripe'

// The slugs no space or app may take (@yaks/platform/names `RESERVED`), and
// the payment provider's name beside them: its doors' prefix (config.ts
// `payments`, payment-doors.ts), so a space by that name would read as the
// provider.
export let RESERVED: Set<string> = new Set([PAYMENT_PREFIX, ...KEPT])
/** Whether no space may be named `slug`: a name no space or app takes, or one
 * the apex serves a page at, where a space's own address would stand
 * (@yaks/platform/names `ROOT`). */
export let unspaced = (slug: string): boolean =>
  RESERVED.has(slug) || ROOT.has(slug)

export let META: { space: string; app: string } = {
  space: PLATFORM_SPACE,
  app: 'platform',
}
// The directory's immutable app handle (door.ts).
export let META_STORE: string = PLATFORM_STORE

/** Every address an app answered at: the slug it wears now, then the ones a
 * rename left behind (`former.slugs`, space-separated). */
export let slugsOf = (
  a?: { slug?: string | null; slugs?: string | null },
): string[] =>
  a?.slug ? [a.slug, ...(a.slugs?.split(/\s+/).filter(Boolean) ?? [])] : []

// A person's address as a hostname label: the local part, lowercased, with
// anything that is not a slug character folded to a dash. `jeff@yak.sh`
// becomes `jeff`; an address that leaves nothing usable becomes `space`,
// and `own()` below numbers it until the name is free.
export let slugFor = (email: string): string => {
  let name = email.split('@')[0].toLowerCase().replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 40)
  return SLUG.test(name) ? name : 'space'
}

// What a person's own space is named for: their address. One with no address
// (who signed up by text) has nothing to name it after, so it is named at
// random until they rename it: one name for all of them would number its way
// past every space already holding it, a read each.
export let slugOf = (row: Row): string =>
  row.email?.address
    ? slugFor(row.email.address)
    : `space-${crypto.randomUUID().slice(0, 6)}`

/**
 * The handle app_new writes, and what a rename — of the app or of its space —
 * must therefore leave alone: the address it was born at, plus a short key off
 * its eid so the string is the app's and not the address's (T-34657).
 *
 * The key is a suffix because the dashboard sorts by the string: `ada/cookbook
 * .1f7c` still reads as ada's cookbook and still sits beside her other apps,
 * which is the whole reason the handle is legible at all rather than a bare
 * eid. Jeff: "i *do* like being able to see these names in the cloudflare
 * dashboard".
 *
 * Six hex off the eid's tail (a uuid v4's last twelve are random), which is
 * unique enough that there is no collision branch here — the unique index on
 * `app.store` is what decides it if the impossible happens, the way every other
 * race in this directory is decided.
 */
export let handle = (
  space: Pick<Space, 'slug'>,
  slug: string,
  eid: string,
): string => tagged(`${space.slug}/${slug}`, eid)

/**
 * A space's handle, made the same way one level up: the slug it is born at and
 * the same six hex off its eid, `ada.1f7c3e`. It roots every key the space
 * keeps in the bucket (D-131924), so the bucket still reads as ada's, and a
 * space born later at `ada` — after this one has moved — roots at a handle of
 * its own. A slug is a hostname label with no dot in it, so no handle is ever
 * a slug, the bare ones the backfill wrote included.
 */
export let spaceHandle = (slug: string, eid: string): string =>
  tagged(slug, eid)

let tagged = (name: string, eid: string) =>
  `${name}.${eid.replaceAll('-', '').slice(-6)}`

/**
 * An address history as the two properties that hold it: the head in `slug`,
 * the rest in `slugs`, oldest first — `former` written the way types.ts
 * `slugsOf` reads it. An app wears one and so does a space (T-34658).
 *
 * The whole record every time rather than a patch of one property, because a
 * single call may both leave an address and forget another (T-34659), and two
 * patches of one history disagree about what the history is. A history that has
 * emptied clears both properties, which is a row that redirects from nowhere.
 */
export let addresses = (
  had: string[],
): { slug: string | null; slugs: string | null } => ({
  slug: had[0] ?? null,
  slugs: had.slice(1).join(' ') || null,
})
