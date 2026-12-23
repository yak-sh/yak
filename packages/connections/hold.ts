// What a person may do with a connection and with one app's link to it, asked
// by a connections page of every post and by the tools of a connection or link
// they name that may be another's.
import { edgeEid } from '@yaks/edge'
import type { Bundle, Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import { CONNECTION, USES } from './identity.ts'
import type { Read } from './integrations.ts'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

/**
 * What the person acting for a space holds of a connection, and of one app's
 * link to it. A link joins two sides: the connection, kept by the space or the
 * person it belongs to, and the app, kept by its space. A loan splits them: a
 * copy's link to a connection it borrows is its own space's, but for what the
 * lender keeps of it, which is recalling it and its cap, set through the
 * lender's own app's lend.
 */
export type Hold = {
  /** whose the connection is, where it is this space's or the person's own */
  kept?: 'space' | 'person'
  /** the app is a live app of this space */
  here: boolean
  /** the app's link to the connection, where it has one */
  link?: Comp
}

/** What `person`, acting for `space`, holds of connection `b` and of the link
 * to it from `app`; `here` says whether that is a live app of the space. */
export let holdOf = async (
  read: Read,
  { space, person }: { space: string; person?: string | null },
  b: Bundle | undefined,
  app?: { eid: string; here: boolean },
): Promise<Hold> => {
  let owner = comp(b, CONNECTION).owner
  let [l] = b && app
    ? await read(
      line`.entity.eid=${edgeEid(app.eid, USES, b.entity.eid)}&.${USES}`,
    )
    : []
  return {
    ...!b
      ? {}
      : owner == space
      ? { kept: 'space' }
      : owner == person
      ? { kept: 'person' }
      : {},
    here: !!b && !!app?.here,
    ...l ? { link: comp(l, USES) } : {},
  }
}

let lent = (h: Hold) => h.link?.lender != null

let GONE = 'The requested connection is no longer available in the space.'
let kept = (h: Hold) => h.kept ? undefined : GONE
let here = (h: Hold) => h.here ? undefined : 'Choose a live app in this space.'
let linked = (h: Hold) =>
  h.link ? undefined : 'The requested app no longer uses the connection.'

// Who may call out through a link is its app's space's to say, a copy's
// borrowed link included.
let setting = (h: Hold) =>
  !h.kept && !(h.here && lent(h)) ? GONE : linked(h) ??
    (h.here
      ? undefined
      : lent(h)
      ? 'Who may call out through a copy borrowing it is that copy’s ' +
        'space’s to say; you can change its cap or recall it.'
      : 'Who may call out through that app is its own space’s to say.')

// Each act at one app's link, and what it needs of the hold, as the sentence
// refusing it where the hold falls short. Any other act is on the connection
// alone, and needs only that it is kept here.
let ACTS: Record<string, (h: Hold) => string | undefined> = {
  own: (h) =>
    h.here && lent(h)
      ? undefined
      : 'Choose a connection this space’s app borrows.',
  lend: (h) =>
    h.kept == 'space'
      ? here(h) ?? linked(h)
      : h.here && lent(h)
      ? 'The app borrows the connection. Only the lending space can share the connection with another app.'
      : h.kept
      ? 'Only a connection this space keeps can be lent.'
      : GONE,
  recall: (h) =>
    kept(h) ??
      (lent(h)
        ? undefined
        : 'The requested app does not borrow the connection.'),
  attach: (h) => kept(h) ?? here(h),
  open: setting,
  close: setting,
}

/** Why the person may not do `act` (a connections page's `do`) with what they
 * hold, or nothing where they may: what the page asks of every post, and the
 * connector's tools of a connection or link they name that may be another's. */
export let barred = (act: string, h: Hold): string | undefined =>
  (ACTS[act] ?? kept)(h)
