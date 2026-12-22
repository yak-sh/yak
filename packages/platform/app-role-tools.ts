// App role tools use the host's app store and directory for their effects.
import type { Bundle } from '@yaks/graph'
import { abilityQuery, builtIn, LEVELS } from '@yaks/member'
import { CallError } from '@yaks/tools/errors'
import type { Vocab } from '@yaks/vocab'
import {
  type AppGrant,
  knownRoles,
  roleDefinition,
  roleGrants,
} from './app-roles.ts'

type Args = Record<string, unknown>
type Holder = { person: string; email?: string; role: string }
type Target<S> = {
  space: S
  app: string
  slug: string
  definitions: () => Promise<Bundle[]>
  holders: () => Promise<Holder[]>
  vocab: () => Promise<Vocab>
  write: (rows: Bundle[]) => Promise<void>
  reach: (person: string, roles: string[]) => Promise<unknown>
  personAt: (email: string) => Promise<string | null>
  select: (names: unknown) => Promise<string[]>
  grants: (person: string) => Promise<AppGrant[]>
  assign: (person: string, rows: Bundle[]) => Promise<unknown>
  reviewers: () => Promise<Map<string, string>>
  canReview: (person: string) => Promise<boolean>
  setReviewer: (role: string, reviewer: string | null) => Promise<unknown>
}
type Host<C, S> = {
  target: (ctx: C, args: Args) => Promise<Target<S>>
  spaceInput: unknown
  text: (value: unknown, field: string) => string
  address: (value: unknown) => string
}
type RoleTool<C, S> = {
  name: string
  role: 'owner'
  readOnly?: boolean
  destructive?: boolean
  idempotent?: boolean
  input: {
    type: 'object'
    properties: Record<string, unknown>
    required: string[]
  }
  run: (ctx: C, args: Args) => Promise<{
    text: string
    value: Record<string, unknown>
    space: S
  }>
}

let str = (description: string) => ({ type: 'string', description })
let refuse = (code: string, message: string) => new CallError(code, message)

/** Define, inspect and assign the roles kept by an app. */
export let appRoleTools = <C, S>(
  { target, spaceInput, text, address }: Host<C, S>,
): RoleTool<C, S>[] => {
  let roleProperties = { space: spaceInput, app: str('the app slug') }
  return [
    {
      name: 'app_roles',
      role: 'owner',
      readOnly: true,
      input: { type: 'object', properties: roleProperties, required: ['app'] },
      run: async (ctx, args) => {
        let { space, definitions: load, holders: roster, reviewers } =
          await target(
            ctx,
            args,
          )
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
        return { text: JSON.stringify(value), value, space }
      },
    },
    {
      name: 'role_set',
      role: 'owner',
      destructive: true,
      input: {
        type: 'object',
        properties: {
          ...roleProperties,
          name: str('stable app role name'),
          title: str('the name shown on the People page'),
          body: str('one line describing the role'),
          level: { type: 'string', enum: ['editor', 'viewer'] },
          reviewer: {
            type: ['string', 'null'],
            description:
              "email of a space owner or full editor, 'operator' for this space's Operator, or null for the space owners",
          },
          abilities: {
            type: 'array',
            description: 'what the role may do, each {act, query}',
            items: {
              type: 'object',
              properties: {
                act: { type: 'string', enum: ['read', 'write'] },
                query: str(
                  'a graph query selecting rows, omitted to select all rows',
                ),
              },
              required: ['act'],
            },
          },
        },
        required: ['app', 'name', 'title', 'level', 'abilities'],
      },
      run: async (ctx, args) => {
        let {
          space,
          definitions,
          holders: roster,
          vocab: readVocab,
          write,
          reach,
          personAt,
          canReview,
          setReviewer,
        } = await target(ctx, args)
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
              abilityQuery(vocab, text(ability.query, 'query'))
            } catch (error) {
              throw refuse(
                'arguments',
                error instanceof Error ? error.message : String(error),
              )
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
            let roles = assignments.filter((other) =>
              other.person == row.person
            ).map((
              other,
            ) => other.role)
            let counts = await reach(row.person, roles)
            return { ...row, counts }
          }),
        )
        return {
          text: `Saved ${name}. Holders: ${JSON.stringify(holders)}`,
          value: {
            name,
            holders,
            ...reviewer === undefined ? {} : { reviewer },
          },
          space,
        }
      },
    },
    {
      name: 'role_remove',
      role: 'owner',
      destructive: true,
      input: {
        type: 'object',
        properties: { ...roleProperties, name: str('role name') },
        required: ['app', 'name'],
      },
      run: async (ctx, args) => {
        let { space, slug, definitions, holders: roster, write, setReviewer } =
          await target(
            ctx,
            args,
          )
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
        return {
          text: `Removed ${name}. Holders: ${JSON.stringify(holders)}`,
          value: { name, holders },
          space,
        }
      },
    },
    {
      name: 'member_roles',
      role: 'owner',
      destructive: true,
      idempotent: true,
      input: {
        type: 'object',
        properties: {
          ...roleProperties,
          email: str('the person’s email address'),
          roles: {
            type: 'array',
            items: { type: 'string' },
            description:
              'the app role names the person holds; an empty list removes their grants',
          },
        },
        required: ['app', 'email', 'roles'],
      },
      run: async (ctx, args) => {
        let { space, slug, app, personAt, select, grants, assign } =
          await target(ctx, args)
        let email = address(args.email)
        let [person, names] = await Promise.all([
          personAt(email),
          select(args.roles),
        ])
        if (!person) {
          throw refuse(
            'missing',
            `No account for ${email}. Use member_add to send an invitation.`,
          )
        }
        let held = await grants(person)
        let rows = roleGrants(app, person, held, names)
        await assign(person, rows)
        return {
          text: `${email} holds ${
            names.join(', ') || 'no app roles'
          } on ${slug}`,
          value: { roles: names },
          space,
        }
      },
    },
  ]
}
