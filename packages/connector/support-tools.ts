// The two tools anybody may call, signed in or not: feedback, to the people
// who run the platform, and about, which says what it is and, to a signed-in
// caller, who they are and what they can reach.
import type { Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { saying } from '@yaks/tools/value'
import type { Directory } from '@yaks/platform/directory-client'
import { callNow } from '@yaks/platform/tool-by-name'

/** How a caller signed in, and what that reaches. */
type SignedIn = {
  via: 'session' | 'oauth' | 'grant'
  grant?: string | null
  space?: string | null
  /** when it ends, in epoch seconds */
  until?: number | null
}

/** What a host lends these tools for one caller. */
export type Supporting = {
  support: {
    /** empty where nobody is signed in */
    person: string
    who?: SignedIn
    directory: Pick<Directory, 'known'>
    /** open, read or add to a support thread */
    feedback: (
      args: Comp,
    ) => Promise<{ text: string; value: Record<string, unknown> }>
    /** what the platform is, with how a read reaches a person's apps */
    what: () => string[]
    /** the whole answer to somebody not signed in */
    stranger: () => string
    /** what the apps in reach say about themselves, read afresh: a client
     * caches its instructions while the person's apps change */
    standing?: () => Promise<string>
    /** the tools this door lists now, and the version naming that list */
    roster?: { version: string; names: string[] }
  }
}

type Lent = Supporting['support']

let HOW: Record<SignedIn['via'], string> = {
  session: 'in a signed-in browser',
  oauth: 'through a connector you signed in to',
  grant: 'with a CLI grant',
}

let whoami = async ({ who, person, directory }: Lent) => {
  if (!who) return ''
  let me = await directory.known(person)
  return `You are signed in as ${me?.name ?? person}` +
    `${me ? ` <${me.email}>` : ''}, ${HOW[who.via]}` +
    `${who.grant ? ` ${who.grant}` : ''}` +
    `${
      who.space ? `, which reaches the space ${who.space} and no other` : ''
    }` +
    `${who.until ? `, until ${new Date(who.until * 1000).toISOString()}` : ''}.`
}

let rostered = ({ roster }: Lent) =>
  roster
    ? `The tools here right now, roster ${roster.version}:\n` +
      `${roster.names.join(', ')}\n\nIf a reply ever says the tool list ` +
      'changed, that is this version moving: reconnect, or call about again ' +
      'to see what is here.' +
      (callNow(roster.names) ? `\n\n${callNow(roster.names)}` : '')
    : ''

/** The tools anybody may call. */
export let runs = (
  _host: unknown,
  { reach: { support } }: { reach: Supporting },
): Runs => ({
  feedback: async (call) => {
    let { text, value } = await support.feedback(argsOf(call))
    return saying(text, value)
  },
  // A signed-in caller never hears how to sign in: a model reads that as its
  // next step. The roster is data too, since a client keeps its list by it.
  about: async () => {
    if (!support.person) return saying(support.stranger())
    let [me, standing] = await Promise.all([
      whoami(support),
      support.standing?.(),
    ])
    let { roster } = support
    return saying(
      [me, ...support.what(), standing, rostered(support)].filter(Boolean)
        .join('\n\n'),
      roster ? { roster } : undefined,
    )
  },
})
