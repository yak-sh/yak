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
  change?: boolean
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

/** What a confirmation link carried, once opened: whose press it stands for. */
export type Held = {
  kind: string
  space: string
  target: string
  person: string
}

/** What the door's page says of an act waiting on its press. */
export type Asking = {
  action: string
  title: string
  change?: boolean
  reversible?: boolean
  until: string
  typed: string
  press: string
  lines: string[]
}

/** How the door answers: to sign in, as if there were nothing here, with its
 * page, or by doing the act. */
export type Door<T> =
  | { to: 'sign_in' }
  | { to: 'lost' }
  | {
    to: 'ask'
    page: Asking & {
      stop?: string
      why?: string
      token?: string | null
      status?: number
    }
  }
  | { to: 'act'; space: Space; target: T; page: Asking }

/** The rules of `/space/<slug>/confirm/<kind>/<target>`, the only door an act
 * that cannot be undone is done at: signed in as the space's owner, a GET only
 * draws, and a POST acts, with the letter's ticket or the target's name typed
 * back. Anyone else is answered as if there were no such space. */
export let confirmDoor = async <T, E extends Host>(
  { kind, env, dir, person, slug, target, method, token, confirm, open }: {
    /** the kind the address names, if there is one */
    kind: Kind<T, E> | null
    env: E
    dir: Directory
    /** who is signed in on the web */
    person: string | null
    slug: string
    target: string
    method: string
    /** the ticket the request carries, '' for none */
    token: string
    /** what was typed back */
    confirm: string
    open: (token: string) => Promise<Held | null>
  },
): Promise<Door<T>> => {
  if (!['GET', 'HEAD', 'POST'].includes(method)) return { to: 'lost' }
  if (!person) return { to: 'sign_in' }
  let space = await dir.space(slug)
  if (!kind || !space || (await dir.role(space, person)) != 'owner') {
    return { to: 'lost' }
  }
  let t = await kind.find(dir, space, target, env, person)
  if (!t) return { to: 'lost' }
  let ok = token ? await open(token) : null
  let mine = !!ok && ok.kind == kind.kind && ok.space == space.eid &&
    ok.target == target && ok.person == person
  let page: Asking = {
    action: `/space/${slug}/confirm/${kind.kind}/${target}`,
    title: kind.title(t),
    reversible: kind.reversible,
    change: kind.change,
    until: kind.until(t),
    typed: kind.typed(t),
    press: kind.press(t),
    lines: kind.lines(space, t, env),
  }
  let stop = kind.stop?.(t)
  if (stop) return { to: 'ask', page: { ...page, stop, status: 409 } }
  if (method != 'POST') {
    return {
      to: 'ask',
      page: {
        ...page,
        token: mine ? token : null,
        why: token && !mine
          ? 'That link has expired or was for something else. You can still ' +
            `do this by typing ${page.typed}.`
          : undefined,
      },
    }
  }
  if (!mine && confirm.trim() != page.typed) {
    return {
      to: 'ask',
      page: {
        ...page,
        why: `Type ${page.typed} exactly, and it is done.`,
        status: 400,
      },
    }
  }
  return { to: 'act', space, target: t, page }
}
