// App role tools use the host's app store and directory for their effects.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { newAbility } from './ability.ts'
import { builtIn, LEVELS } from './mod.ts'
import { refuse, text } from '@yaks/tools/arguments'
import {
  CallError,
  commandRef,
  type RefusalText,
  refusalWords,
} from '@yaks/tools/errors'
import { saying } from '@yaks/tools/value'
import { missingComponent, type Vocab } from '@yaks/vocab'
import {
  type AppGrant,
  knownRoles,
  roleDefinition,
  roleGrants,
} from './app-roles.ts'

type Holder = { person: string; email?: string; role: string }
/** One app, as its roles are read and changed. */
export type Target = {
  app: string
  slug: string
  /** the app as a call names it, `space/app` */
  address: string
  definitions: () => Promise<Bundle[]>
  holders: () => Promise<Holder[]>
  /** the live release's words */
  vocab: () => Promise<Vocab>
  /** what the app's open draft says of a word its live release lacks */
  drafted: (word: string) => Promise<RefusalText | undefined>
  write: (rows: Bundle[]) => Promise<void>
  reach: (person: string, roles: string[]) => Promise<unknown>
  personAt: (email: string) => Promise<string | null>
  select: (names: unknown) => Promise<string[]>
  grants: (person: string) => Promise<AppGrant[]>
  assign: (person: string, rows: Bundle[]) => Promise<unknown>
  reviewers: () => Promise<Map<string, string>>
  canReview: (person: string) => Promise<boolean>
  setReviewer: (role: string, reviewer: string | null) => Promise<unknown>
  /** each pass's link, landing on `page`; none for an eid no pass has */
  links: (
    passes: string[],
    page: string,
  ) => Promise<{ pass: string; link: string | null }[]>
}
/** What a host lends these tools, as their `reach` option. */
export type RoleReach = {
  roles: {
    /** the app a call names, in a space the caller owns */
    target: (args: Comp) => Promise<Target>
    /** an address in the one spelling the platform stores, or a refusal */
    address: (value: unknown) => string
  }
}

// A word the live release lacks is refused naming the app that was read, and
// what its draft says of the word: a role is checked against live words alone.
let unread = async (
  error: unknown,
  { address, drafted }: Pick<Target, 'address' | 'drafted'>,
): Promise<CallError> => {
  let message = error instanceof Error ? error.message : String(error)
  let word = missingComponent(message)
  if (!word) return refuse('arguments', message)
  let live = `A role is checked against the live vocabulary of ${address}.`
  let draft = await drafted(word)
  return new CallError(
    'arguments',
    message,
    draft ? refusalWords(`${live} `, draft) : live,
  )
}

/** Define, inspect and assign the roles kept by an app: the tools
 * ./vocab/app-roles.vocab.json declares. */
export let runs = (
  _host: unknown,
  { reach: { roles: { target, address } } }: { reach: RoleReach },
): Runs => ({
  app_roles: async (call) => {
    let args = argsOf(call)
    let { definitions: load, holders: roster, reviewers } = await target(args)
    let [definitions, holders, assignedReviewers] = await Promise.all([
      load(),
      roster(),
      reviewers(),
    ])
    let removed = knownRoles(definitions, holders.map(({ role }) => role))
    let value = {
      builtIn: [...LEVELS].reverse(),
      definitions,
      holders,
      removed,
      reviewers: Object.fromEntries(assignedReviewers),
    }
    return saying(JSON.stringify(value), value)
  },
  role_set: async (call) => {
    let args = argsOf(call)
    let {
      address: named,
      drafted,
      definitions,
      holders: roster,
      vocab: readVocab,
      write,
      reach,
      personAt,
      canReview,
      setReviewer,
    } = await target(args)
    let name = text(args.name, 'name'), level = args.level
    if (!/^[a-z][a-z0-9_-]*$/.test(name) || builtIn(name)) {
      throw refuse(
        'arguments',
        'Choose a custom role name using lowercase letters, digits, hyphens or underscores',
      )
    }
    if (level !== 'editor' && level !== 'viewer') {
      throw refuse('arguments', 'Choose editor or viewer for the level')
    }
    let reviewer: string | null | undefined
    if (args.reviewer === null || args.reviewer === 'operator') {
      reviewer = args.reviewer
    } else if (args.reviewer !== undefined) {
      reviewer = await personAt(address(args.reviewer))
      if (!reviewer || !await canReview(reviewer)) {
        throw refuse(
          'arguments',
          'Choose a space owner or a full editor of this app as its reviewer',
        )
      }
    }
    let vocab = await readVocab()
    let abilities = args.abilities
    if (!Array.isArray(abilities)) {
      throw refuse('arguments', 'Provide an abilities list')
    }
    for (let ability of abilities) {
      if (ability?.act != 'read' && ability?.act != 'write') {
        throw refuse('arguments', 'An ability needs a read or write act')
      }
      if (ability.query != null) {
        try {
          newAbility(vocab, text(ability.query, 'query'))
        } catch (error) {
          throw await unread(error, { address: named, drafted })
        }
      }
    }
    let rows = await definitions()
    await write(
      roleDefinition(
        rows,
        name,
        level,
        text(args.title, 'title'),
        args.body == null ? '' : text(args.body, 'body'),
        abilities,
      ),
    )
    if (reviewer !== undefined) await setReviewer(name, reviewer)
    let assignments = await roster()
    let holders = await Promise.all(
      assignments.filter((row) => row.role == name).map(async (row) => {
        let roles = assignments.filter((other) => other.person == row.person)
          .map((
            other,
          ) => other.role)
        let counts = await reach(row.person, roles)
        return { ...row, counts }
      }),
    )
    return saying(`Saved ${name}. Holders: ${JSON.stringify(holders)}`, {
      name,
      holders,
      ...reviewer === undefined ? {} : { reviewer },
    })
  },
  role_remove: async (call) => {
    let args = argsOf(call)
    let { slug, definitions, holders: roster, write, setReviewer } =
      await target(args)
    let name = text(args.name, 'name')
    let [rows, assignments] = await Promise.all([definitions(), roster()])
    let found = rows.find((row) =>
      (row.app_role as { name?: string } | undefined)?.name == name
    )
    if (!found) {
      throw refuse('missing', `No custom role named ${name} on ${slug}`)
    }
    await write([{
      entity: found.entity,
      tombstone: {},
    }])
    await setReviewer(name, null)
    let holders = assignments.filter((row) => row.role == name)
    return saying(`Removed ${name}. Holders: ${JSON.stringify(holders)}`, {
      name,
      holders,
    })
  },
  pass_link: async (call) => {
    let args = argsOf(call)
    let { slug, links } = await target(args)
    let passes = args.passes
    if (
      !Array.isArray(passes) || !passes.length ||
      passes.some((p) => typeof p != 'string')
    ) throw refuse('arguments', 'passes: a list of pass row eids')
    let made = await links(
      [...new Set(passes as string[])],
      args.page == null ? '' : text(args.page, 'page'),
    )
    let missing = made.filter((m) => !m.link).map((m) => m.pass)
    if (missing.length) {
      throw refuse('missing', `No pass on ${slug} has id ${missing.join(', ')}`)
    }
    return saying(made.map((m) => `${m.pass} ${m.link}`).join('\n'), {
      links: made,
    })
  },
  member_roles: async (call) => {
    let args = argsOf(call)
    let { slug, app, personAt, select, grants, assign } = await target(args)
    let email = address(args.email)
    let [person, names] = await Promise.all([
      personAt(email),
      select(args.roles),
    ])
    if (!person) {
      throw refuse(
        'missing',
        refusalWords(
          `No account for ${email}. Use `,
          commandRef('member_add'),
          ` to send an invitation.`,
        ),
      )
    }
    let held = await grants(person)
    let rows = roleGrants(app, person, held, names)
    await assign(person, rows)
    return saying(
      `${email} holds ${names.join(', ') || 'no app roles'} on ${slug}`,
      { roles: names },
    )
  },
})
