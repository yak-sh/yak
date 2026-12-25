// An act only a person may do, as data: how its target is found again, what
// they are told and type back, and the act.
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'

/** One act a person confirms, on a target found again at the door. */
export type Kind<T, E> = {
  /** The name its door and ticket carry. */
  kind: string
  /** Whether this press keeps the target recoverable in the trash. */
  reversible?: boolean
  /** The target, if this space or its authenticated owner still holds it. */
  find: (
    dir: Directory,
    space: Space,
    target: string,
    env: E,
    person?: string,
  ) => Promise<T | null>
  /** What the person types back when they came without the ticket. */
  typed: (t: T) => string
  /** The letter's subject and the page's title: a question. */
  title: (t: T) => string
  /** Where things stand until they press. */
  until: (t: T) => string
  /** Why it cannot be done now, or nothing. */
  stop?: (t: T) => string
  /** What it destroys, in the words the letter and the page both say. */
  lines: (space: Space, t: T, env: Host) => string[]
  /** The button's words. */
  press: (t: T) => string
  /** The act, answering what was done. */
  act: (
    env: E,
    dir: Directory,
    space: Space,
    t: T,
    who: Who,
  ) => Promise<string>
}
