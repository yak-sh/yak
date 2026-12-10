// The connector's `grant`: a token that signs a terminal in as the person, for
// a few hours, perhaps narrowed to one space, and its revoke. A grant is a
// principal (this package's README, Terms) that is never more than the person
// it stands for. Where grants are kept and how one is minted are the host's
// (`Ledger`; yaks.app's is workers/yak grants.ts); what is here is who may
// mint or end one, and what the answer says.
//
// It is the one tool whose answer is a secret, so the words around it say
// what to do with it in one line and what it is worth in the next.
import { CallError } from '@yaks/tools/errors'

let refuse = (code: string, message: string) => new CallError(code, message)

let str = (description: string) => ({ type: 'string', description })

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

/** What the host lends the tool. */
export type Host<C, S extends { slug: string }> = {
  /** what every token starts with */
  prefix: string
  /** the hours a grant lasts by default, and the range one may ask for */
  hours: {
    default: number
    range: { exclusiveMinimum: number; maximum: number }
  }
  person: (ctx: C) => string
  signed: (ctx: C) => Signed | undefined
  /** the ledger, or undefined where grants are not switched on */
  ledger: (ctx: C) => Ledger<S> | undefined
  /** the space `args` names, refused where the caller has no seat */
  space: (ctx: C, args: Record<string, unknown>) => Promise<S>
}

/** The tool, without its words. */
export type GrantTool<C> = {
  name: 'grant'
  role: 'self'
  destructive: false
  input: {
    type: 'object'
    properties: Record<string, unknown>
    if: Record<string, unknown>
    then: Record<string, unknown>
  }
  run: (ctx: C, args: Record<string, unknown>) => Promise<{ text: string }>
}

let text = (v: unknown, what: string) => {
  if (typeof v != 'string' || !v) {
    throw refuse('arguments', `${what} is required`)
  }
  return v
}

/** The connector's `grant` over `host`. */
export let grantTool = <C, S extends { slug: string }>(
  host: Host<C, S>,
): GrantTool<C> => ({
  name: 'grant',
  role: 'self',
  // It mints; the undo of a mint is the revoke that is also here, and a
  // revoke ends a token that was going to end anyway.
  destructive: false,
  input: {
    type: 'object',
    properties: {
      hours: {
        type: 'number',
        description: `how long it lasts, in hours: ${host.hours.default} by ` +
          `default, more than ${host.hours.range.exclusiveMinimum} and at most ${host.hours.range.maximum}`,
      },
      space: str(
        'limit it to this space slug: a token naming one reaches that ' +
          "space's apps and nothing else of the person's",
      ),
      revoke: str(
        'revoke a token instead of creating one: its id, a prefix of ' +
          'one, or the token itself. Every other argument is ignored when ' +
          'this is given',
      ),
    },
    if: { not: { required: ['revoke'] } },
    then: { properties: { hours: host.hours.range } },
  },
  run: async (ctx, args) => {
    let book = host.ledger(ctx)
    if (!book) throw refuse('unavailable', 'grants are not switched on here')
    let who = host.signed(ctx)
    let person = host.person(ctx)
    if (who?.space && who.via == 'session') {
      throw refuse(
        'access',
        'A credential for one space cannot manage account grants. ' +
          'Use the connector or the browser where you signed in.',
      )
    }
    if (args.revoke != null) {
      let said = text(args.revoke, 'revoke')
      // The token itself names its grant: what `yak logout` hands back, so a
      // terminal ends the token it holds without ever reading its id. Never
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
      return {
        text: gone.length
          ? `Revoked ${gone.join(', ')}. Whatever was holding ` +
            `${gone.length > 1 ? 'those tokens' : 'that token'} is signed ` +
            'out within the minute.'
          : token
          ? 'That token is not live: it expired, or was revoked already.'
          : `Nothing of yours is named ${said}. A grant is gone the moment ` +
            'it expires, so an old one needs no revoking.',
      }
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
    let space = args.space == null ? null : await host.space(ctx, args)
    let hours = args.hours == null ? host.hours.default : Number(args.hours)
    let { grant, token } = await book.mint({ person, space, hours })
    return {
      text: `yak login ${token}\n\n` +
        'Paste that line into a terminal where the `yak` CLI is ' +
        'installed. The token is shown once and kept nowhere it can be ' +
        'read back — if it is lost, mint another. It is this person, with ' +
        'exactly the access they have here and no more, until ' +
        `${new Date(grant.exp * 1000).toISOString()} — ` +
        `${hours} ${hours == 1 ? 'hour' : 'hours'} from now.` +
        (space ? ` It reaches ${space.slug} and no other space.` : '') +
        `\n\nTake it back sooner: grant with revoke ${grant.id}.`,
    }
  },
})
