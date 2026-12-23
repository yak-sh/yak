// The connector's `grant`: a token that signs a terminal in as the person, for
// a few hours, perhaps narrowed to one space, and its revoke. A grant is a
// principal (this package's README, Terms) that is never more than the person
// it stands for. Where grants are kept and how one is minted are the host's
// (`Ledger`; yaks.app's is workers/yak grants.ts); what is here is who may
// mint or end one, and what the answer says.
//
// It is the one tool whose answer is a secret, so the words around it say
// what to do with it in one line and what it is worth in the next.
import type { Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { refuse, text } from '@yaks/tools/arguments'
import { saying } from '@yaks/tools/value'

/** How the caller of one call signed in: `via` a session, a connector's
 * token or a `grant` (whose id is `grant`), and the one `space` a narrowed
 * credential reaches. */
export type Signed = { via?: string; grant?: string; space?: unknown }

/** Where a host keeps grants. */
export type Ledger<S> = {
  /** the grant id a token names, or undefined where it is not live */
  held: (token: string) => Promise<string | undefined>
  /** end the person's grants named by an id or a prefix of one; their ids */
  revoke: (person: string, named: string) => Promise<string[]>
  mint: (o: { person: string; space: S | null; hours: number }) => Promise<{
    grant: { id: string; exp: number }
    token: string
  }>
}

/** What a host lends the tool for one call. */
export type Granting<S extends { slug: string }> = {
  /** what every token starts with */
  prefix: string
  /** the hours a grant lasts when none are asked for */
  hours: number
  person: string
  signed?: Signed
  /** the ledger, absent where grants are not switched on */
  ledger?: Ledger<S>
  /** the space `args` names, refused where the caller has no seat */
  space: (args: Comp) => Promise<S>
}

/** `grant`, declared in ./space.vocab.json. */
export let grantRuns = <S extends { slug: string }>(
  host: Granting<S>,
): Runs => ({
  grant: async (call) => {
    let args = argsOf(call)
    let book = host.ledger
    if (!book) throw refuse('unavailable', 'grants are not switched on here')
    let who = host.signed
    let person = host.person
    if (who?.space && who.via == 'session') {
      throw refuse(
        'access',
        'A credential for one space cannot manage account grants. ' +
          'Use the connector or the browser where you signed in.',
      )
    }
    if (args.revoke != null) {
      let said = text(args.revoke, 'revoke')
      // The token itself names its grant: what a terminal hands back, so it
      // ends the token it holds without ever reading its id. Never
      // said back, since the answer is kept where a token must not be.
      let token = said.startsWith(host.prefix)
      let named = token ? await book.held(said) : said
      // A grant ends itself and nothing else: one that leaked must not be
      // able to sign the person out of every other terminal.
      if (who?.via == 'grant' && named != who.grant) {
        throw refuse(
          'access',
          'This call is signed in with a grant, and a grant can revoke ' +
            'only itself. Revoke others where you signed in — the ' +
            'connector, or the browser.',
        )
      }
      let gone = named ? await book.revoke(person, named) : []
      return saying(
        gone.length
          ? `Revoked ${gone.join(', ')}. Whatever was holding ` +
            `${gone.length > 1 ? 'those tokens' : 'that token'} is signed ` +
            'out within the minute.'
          : token
          ? 'That token is not live: it expired, or was revoked already.'
          : `Nothing of yours is named ${said}. A grant is gone the moment ` +
            'it expires, so an old one needs no revoking.',
      )
    }
    // A grant cannot mint a grant. Otherwise a token that leaked would keep
    // minting itself a fresh one for as long as anybody held it, and a short
    // life that renews itself is not a short life. One comes from where the
    // person signed in.
    if (who?.via == 'grant') {
      throw refuse(
        'access',
        'This call is signed in with a grant, and a grant cannot mint ' +
          'another. Ask for one where you signed in — the connector, or ' +
          'the browser.',
      )
    }
    // Naming a space they cannot reach is refused here, where the refusal can
    // say which: a grant is never more than the person, so a narrowing to
    // somewhere they do not belong would only be a token that reaches
    // nothing.
    let space = args.space == null ? null : await host.space(args)
    let hours = args.hours == null ? host.hours : Number(args.hours)
    let { grant, token } = await book.mint({ person, space, hours })
    return saying(
      `yak login ${token}\n\n` +
        'Paste that line into a terminal where the `yak` CLI is ' +
        'installed. The token is shown once and kept nowhere it can be ' +
        'read back — if it is lost, mint another. It is this person, with ' +
        'exactly the access they have here and no more, until ' +
        `${new Date(grant.exp * 1000).toISOString()} — ` +
        `${hours} ${hours == 1 ? 'hour' : 'hours'} from now.` +
        (space ? ` It reaches ${space.slug} and no other space.` : '') +
        `\n\nTake it back sooner: grant with revoke ${grant.id}.`,
    )
  },
})
