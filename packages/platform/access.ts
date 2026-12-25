// The access words a platform file reads without reading @yaks/member, which
// sits above this package: a level on an app, the mode an app stands in, and
// which components a person owns.

/** What a `grant` gives one principal on one app: `owner` shares and deletes
 * it, `editor` writes it, `viewer` reads it. */
export type Level = 'owner' | 'editor' | 'viewer'

/** The modes an app can be in. */
export let MODES: readonly ['public', 'open', 'private', 'friends'] = [
  'public',
  'open',
  'private',
  'friends',
]

/** What an app allows everyone with no grant on it:
 *
 * - `public` — anyone with the link reads it; only the granted write.
 * - `open` — anyone with the link reads it and writes it, signed in or not.
 * - `private` — only principals holding a permission see it at all.
 * - `friends` — confirmed friends of a space owner may also read it.
 */
export type Mode = typeof MODES[number]

/** May a principal holding this level write? An `owner` and an `editor` write;
 * a `viewer`, and a principal holding nothing, do not. */
export let writes = (l: Level | null): boolean => l == 'owner' || l == 'editor'

/** Component → owner: `entity` keeps just this aspect private on the person's
 * entity; a local reference property makes the entire entity private. */
export type Personal = Record<string, string>
