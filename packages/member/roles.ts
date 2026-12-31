// App role definitions are read from the same store as the rows they select.
import { after } from '@yaks/fp'
import {
  type Actor,
  type Bundle,
  type Comp,
  dead,
  deathPlan,
  type Hook,
  type Plugin,
  type ReadTx,
  type Tx,
  withPerson,
} from '@yaks/graph'
import { actorOf, PROVENANCE } from '@yaks/graph/provenance'
import { absent, type And, and, eq, or, type Query } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import { abilityQuery, newAbility } from './ability.ts'
import { Denied } from './deny.ts'
import { PASS, passReads, passWrites } from './passes.ts'
import { modeOn } from './policy.ts'
import { PRIVACY } from './privacy.ts'
import { type Level, LEVELS, writes } from './words.ts'

/** The rows shared by a published app and its installed copies. */
export let ROLE_DEFINITIONS = ['app_role', 'app_ability']

export let builtIn = (name: string): name is Level =>
  LEVELS.includes(name as Level)

export let roleRows = (
  tx: Pick<ReadTx, 'read'>,
): Bundle[] | Promise<Bundle[]> =>
  tx.read('.app_role|.app_ability', {}, ROLE_DEFINITIONS.concat('doc'))

/** The highest level among the roles the app recognizes. */
export let roleLevel = (
  names: readonly string[],
  rows: Bundle[] = [],
): Level | null => {
  let levels = new Set(names.filter(builtIn))
  for (let row of rows) {
    let role = row.app_role as Comp | undefined
    if (
      role && names.includes(String(role.name)) && !builtIn(String(role.name))
    ) {
      let level = role.level
      if (level === 'editor' || level === 'viewer') levels.add(level)
    }
  }
  return LEVELS.findLast((level) => levels.has(level)) ?? null
}

export { abilityQuery, newAbility }

let none = and(absent('entity.eid'))
let fits = (
  vocab: Vocab,
  person: string,
  names: readonly string[],
  rows: Bundle[],
  act: 'read' | 'write',
): Query | undefined => {
  if (names.some((name) => builtIn(name) && (act == 'read' || writes(name)))) {
    return undefined
  }
  let held = new Set(
    rows.filter((row) => {
      let role = row.app_role as Comp | undefined
      return role && !builtIn(String(role.name)) &&
        names.includes(String(role.name)) &&
        (role.level == 'editor' || act == 'read' && role.level == 'viewer')
    }).map((row) => row.entity.eid),
  )
  let arms: Query[] = []
  for (let row of rows) {
    let ability = row.app_ability as Comp | undefined
    if (!ability || ability.act != act || !held.has(String(ability.role))) {
      continue
    }
    let query = ability.query
    if (query == null || query === '') return undefined
    if (typeof query != 'string') continue
    try {
      arms.push(withPerson(vocab, abilityQuery(vocab, query), person))
    } catch {
      // A release can retire a component a stored ability used to select.
      // That ability then selects nothing until the app's policy is updated.
    }
  }
  return arms.length ? and(or(...arms)) : none
}

/** Who writes by the rows a query names: a person by their app roles, or a
 * browser, with nobody signed in or somebody who holds nothing else, by its
 * passes. */
export type Holder = {
  person: string | null
  roles: readonly string[]
  passes?: readonly string[]
}
type AppRoles = {
  app: string
  vocab: Vocab
  holder: (actor: Actor) => Holder | undefined
  /** Personal components the host keeps available to its editors, and the
   * companion components each may hold. Ownership is still checked by the
   * personal policy. */
  personalRows?: Record<string, readonly string[]>
  /** The host's predicate for a committed shape, where it keeps one. */
  readShape?: (component: string, optional: string[]) => And
  /** The clock a pass's `from` and `until` are read against. */
  now?: () => number
}

let denied = (holder: Holder, app: string) =>
  new Denied(holder.person, app, 'editor', 'write')

let permits = (
  tx: ReadTx,
  ids: string[],
  query: Query,
  refuse: () => Error,
) => {
  if (!ids.length) return undefined
  return after(
    tx.read(query, { eids: ids, unordered: true }, ['entity']),
    (rows) => {
      if (rows.length != ids.length) throw refuse()
    },
  )
}

let alone = (vocab: Vocab, component: string, optional: string[]) => {
  let own = new Set(['entity', component, ...optional])
  return and(...vocab.all.filter((word) => !own.has(word)).map(absent))
}

/** Scope private reads, to a role's abilities or to what a pass opens
 * (./passes.ts), and check a role's or a pass's writes in both transaction
 * states. */
export let appRoles = (
  { app, vocab, holder, personalRows = {}, readShape, now = Date.now }:
    AppRoles,
): Plugin => {
  // An editor's private working rows are independent of app data grants.
  // The exception covers the entire shape, so attaching a personal component
  // cannot give another route to an app row or a permission record.
  let personal = Object.entries(personalRows).flatMap(([name, companions]) => {
    let comp = vocab.comp(name)
    let by = comp?.keywords.personal
    if (typeof by != 'string' || !vocab.prop(name, by)?.ref) return []
    let optional = [PRIVACY, ...PROVENANCE, ...companions]
      .filter((word) => vocab.comp(word))
    // A transaction's component patches can precede its classification.
    let pending = alone(vocab, name, optional)
    let reads = comp?.wire === false
      ? undefined
      : readShape?.(name, optional) ?? pending
    return [{
      write: (person: string) => and(eq(`${name}.${by}`, person), pending),
      read: reads &&
        ((person: string) => and(eq(`${name}.${by}`, person), reads)),
    }]
  })
  let forRole = (
    person: string,
    roles: readonly string[],
    definitions: Bundle[],
    act: 'read' | 'write',
  ) => {
    let query = fits(vocab, person, roles, definitions, act)
    if (!query || !personal.length || !writes(roleLevel(roles, definitions))) {
      return query
    }
    let owned = personal.flatMap((row) => row[act] ? [row[act](person)] : [])
    return owned.length ? and(or(query, ...owned)) : query
  }
  // The rows a holder may change, or undefined for any: an `open` app is
  // written by its mode, and a pass there narrows nothing.
  let changes = (tx: Tx, { person, roles, passes }: Holder) =>
    passes?.length
      ? after(
        modeOn(tx, app),
        (mode) =>
          mode == 'open' ? undefined : after(
            tx.get([...passes!], [PASS]),
            (rows) => passWrites(vocab, rows, now()),
          ),
      )
      : after(
        roleRows(tx),
        (definitions) => forRole(person!, roles, definitions, 'write'),
      )
  let checking = (tx: Tx, found: Holder, bundles: Bundle[], before: boolean) =>
    after(changes(tx, found), (query) => {
      if (!query) return bundles
      let ids = [
        ...new Set(
          bundles.filter((b) => b.entity.eid).map((b) => b.entity.eid),
        ),
      ]
      let refuse = () => denied(found, app)
      if (!before) {
        let removed = new Set(bundles.filter(dead).map((b) => b.entity.eid))
        return after(
          permits(tx, ids.filter((eid) => !removed.has(eid)), query, refuse),
          () => bundles,
        )
      }
      return after(
        tx.get(ids, ['entity']),
        (rows) =>
          after(
            permits(
              tx,
              rows.filter((b) => !dead(b)).map((b) => b.entity.eid),
              query,
              refuse,
            ),
            () => bundles,
          ),
      )
    })

  let held = (bundles: Bundle[]) => {
    let found = holder(actorOf(bundles) ?? {})
    if (found?.passes?.length) return found
    return found?.roles.some((role) => !builtIn(role)) &&
        !found.roles.some((role) => role == 'owner' || role == 'editor')
      ? found
      : undefined
  }

  let authorize: Hook = (bundles, tx, _error, context) => {
    let found = context?.trusted ? undefined : held(bundles)
    return found ? checking(tx, found, bundles, true) : bundles
  }
  let scope: NonNullable<Plugin['scope']> = ({ tx, opts }) => {
    let { person, roles, passes } = opts
    let passing = !writes(opts.level as Level) && !!passes?.length
    let roled = !!person && !!roles?.some((name) => !builtIn(name))
    if (!passing && !roled) return
    let mode = modeOn(tx, app)
    if (mode == 'public' || mode == 'open') return
    if (passing) {
      // A pass holder reads what their passes open, and nothing else.
      let held = tx.get([...passes!], [PASS])
      return {
        entity: Array.isArray(held) ? passReads(vocab, held, now()) : none,
        dependencies: [PASS],
      }
    }
    let rows = roleRows(tx)
    return {
      entity: Array.isArray(rows)
        ? forRole(person!, roles!, rows, 'read')
        : none,
      dependencies: ROLE_DEFINITIONS,
    }
  }
  return {
    name: '@yaks/member/roles',
    scope,
    reads: (opts) =>
      !!opts.roles?.some((name) => !builtIn(name)) || !!opts.passes?.length,
    answer: ({ tx, opts, screened }, rows) => {
      if (screened || !rows.length) return rows
      let visibility = scope({ tx, opts })
      if (!visibility?.entity) return rows
      return after(
        tx.get(rows.map((b) => b.entity.eid), ['entity'], {
          visibility,
          graves: true,
        }),
        (found) => {
          let seen = new Set(found.map((b) => b.entity.eid))
          // A deletion stays, so a write's answer names what it deleted: no
          // scope admits a deleted row the store keeps no history of.
          return rows.filter((b) => dead(b) || seen.has(b.entity.eid))
        },
      )
    },
    authorize,
    hooks: {
      rules: (rows, tx, _error, context) => {
        let found = context?.trusted
          ? undefined
          : held(context?.bundles ?? rows)
        if (!found) return rows
        let killed = rows.filter(dead).map((b) => b.entity.eid)
        return after(
          killed.length ? deathPlan(tx, vocab, killed) : undefined,
          (plan) =>
            after(
              checking(tx, found, [
                ...rows,
                ...plan?.gone.map(({ eid }) => ({ entity: { eid } })) ?? [],
                ...plan?.loose.map(({ eid }) => ({ entity: { eid } })) ?? [],
              ], true),
              () => rows,
            ),
        )
      },
      cascade: (bundles, tx, _error, context) => {
        let found = context?.trusted
          ? undefined
          : held(context?.bundles ?? bundles)
        return found ? checking(tx, found, bundles, false) : bundles
      },
    },
  }
}
