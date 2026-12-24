// Pair a screen through the host's directory. Both the web and the connector use this pairing.
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { labelKey } from '@yaks/secrets/signed'
import { type Directory, idOf } from '@yaks/directory/directory'

/** The letters a code is made of: RFC 8628 §6.1's, no vowels, so no code
 * spells a word, and none of the letters a TV's font confuses. */
export let LETTERS: string = 'BCDFGHJKLMNPQRSTVWXZ'

/** How many letters a code has: 20⁸, about 26 billion, against codes that
 * stand ten minutes ({@link LIFE}, a sign-in code's). */
export let LENGTH: number = 8

/** A fresh code. */
export let code = (): string =>
  Array.from(
    crypto.getRandomValues(new Uint32Array(LENGTH)),
    (n) => LETTERS[n % LETTERS.length],
  ).join('')

/** A code as a person typed it, or null for one that cannot be any code:
 * case, spaces and the dash between its halves are nobody's mistake. */
export let typed = (said: string): string | null => {
  let letters = said.toUpperCase().replace(/[\s-]/g, '')
  return letters.length == LENGTH &&
      [...letters].every((l) => LETTERS.includes(l))
    ? letters
    : null
}

/** A code as the TV shows it: two halves of four. */
export let shown = (code: string): string =>
  `${code.slice(0, 4)}-${code.slice(4)}`

/** The TV's row: named for its code under the platform's secret, so the
 * eid says nothing of the code and nobody without the secret can name it. */
export let screenAt = async (code: string, secret: string): Promise<string> =>
  derivedEid(
    `screen|${
      new Uint8Array(
        await crypto.subtle.sign(
          'HMAC',
          await labelKey(secret, 'yaks.app/screen'),
          new TextEncoder().encode(code),
        ),
      ).toHex()
    }`,
  )

/** A pairing, as its row reads. */
export type Screen = {
  eid: string
  person: string
  paired: string
  at: string | null
}

export let screenOf = (row: Bundle): Screen | null => {
  let s = row.screen as
    | { person?: unknown; paired?: string; at?: string }
    | undefined
  return s?.person && s.paired
    ? {
      eid: row.entity.eid,
      person: idOf(s.person as string),
      paired: s.paired,
      at: s.at ?? null,
    }
    : null
}

/** The pairing standing at a row, or null. */
export let screen = async (
  dir: Pick<Directory, 'read'>,
  eid: string,
): Promise<Screen | null> => {
  let [row] = await dir.read(line`.entity.eid=${eid}&.screen`)
  return row ? screenOf(row) : null
}

/** Why a code pairs nothing, said to the person who typed it. */
export let UNKNOWN: string =
  'That code does not match a screen. Check the code on your TV and try again.'

/**
 * Pair the TV showing `code` with `person`. Only a code no pairing stands at
 * is paired; one already paired with this person is theirs already.
 */
export let pair = async (
  dir: Pick<Directory, 'read' | 'stamp'>,
  secret: string,
  person: string,
  said: string,
  now: number,
): Promise<string | null> => {
  let letters = typed(said)
  if (!letters) return UNKNOWN
  let eid = await screenAt(letters, secret)
  let standing = await screen(dir, eid)
  if (standing) return standing.person == person ? null : UNKNOWN
  try {
    await dir.stamp({
      entities: [{
        entity: { eid },
        screen: { person, paired: new Date(now).toISOString() },
        $was: { screen: { person: token(null) } },
      }],
    })
  } catch (e) {
    if (e instanceof Stale) return UNKNOWN
    throw e
  }
  return null
}
