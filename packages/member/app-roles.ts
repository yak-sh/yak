// Role assignment and definition patches, shared by the app tools and People.
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { derivedEid, eidOf } from '@yaks/graph/identity'
import { type Level } from './mod.ts'
import type { VocabDoc } from '@yaks/vocab'
import directoryJson from '@yaks/platform/vocab/directory.vocab.json' with {
  type: 'json',
}

export type AppGrant = { eid: string; access: string; build: boolean }

let reviewEid = eidOf(directoryJson as VocabDoc, 'app_role_review')

/** Store or clear a local reviewer. It stays with the app's space. */
export let roleReview = (
  app: string,
  role: string,
  reviewer: string | null,
): Bundle => ({
  entity: { eid: reviewEid(app, role) },
  app_role_review: reviewer
    ? {
      app,
      role,
      person: reviewer == 'operator' ? null : reviewer,
      operator: reviewer == 'operator' ? true : null,
    }
    : null,
})

/** Store one grant per app, person and role. Preserve the app's build grant. */
export let roleGrants = (
  app: string,
  person: string,
  existing: AppGrant[],
  names: readonly string[],
): Bundle[] => {
  let had = new Map(existing.map((g) => [g.access, g]))
  let build = existing.some((g) => g.build) &&
    !existing.some((g) => g.build && names.includes(g.access))
  return [
    ...names.flatMap((access, i): Bundle[] => {
      let row = had.get(access)
      let carry = build && i == 0
      if (row && !carry) return []
      return [{
        entity: {
          eid: row?.eid ??
            derivedEid(JSON.stringify(['grant', app, person, access])),
        },
        grant: { app, person, access, ...(carry && { build: true }) },
      }]
    }),
    ...existing.filter((g) => !names.includes(g.access)).map((g) => ({
      entity: { eid: g.eid },
      tombstone: {},
    })),
  ]
}

export let roleDefinition = (
  rows: Bundle[],
  name: string,
  level: Level,
  title: string,
  body: string,
  abilities: { act: 'read' | 'write'; query?: string }[],
): Bundle[] => {
  let eid =
    rows.find((row) => (row.app_role as Comp | undefined)?.name == name)?.entity
      .eid ?? mint()
  return [
    { entity: { eid }, app_role: { name, level }, doc: { title, body } },
    ...rows.filter((row) => (row.app_ability as Comp | undefined)?.role == eid)
      .map(
        (row) => ({
          entity: { eid: row.entity.eid },
          tombstone: {},
        }),
      ),
    ...abilities.map(({ act, query }) => ({
      entity: { eid: mint() },
      app_ability: { role: eid, act, query },
    })),
  ]
}

/** Validate requested role names against one app's definitions. */
export let knownRoles = (rows: Bundle[], names: string[]): string[] => {
  let known = new Set([
    'owner',
    'editor',
    'viewer',
    ...rows.flatMap((row) =>
      row.app_role ? [String((row.app_role as Comp).name)] : []
    ),
  ])
  return [...new Set(names)].filter((name) => !known.has(name))
}
