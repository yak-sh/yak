/**
 * What a space's Apps page (./space-apps-view.ts) is drawn from, as the tab's
 * page graph holds it (D-475 step 5):
 *
 * - `spaceApp{space, app, slug, title, …, made, deployed}`: each app the page
 *   lists, with when it was made and last deployed and who did each, which
 *   the directory answers as a read of the person (yaks.app's side.ts), live,
 *   so an app made, renamed, deployed or trashed elsewhere shows at once.
 * - `appRepair{space, app, says}` holds the Operator's status for a problem
 *   this person encountered. It carries no diagnostic details.
 *
 * Whether an agent is connected is the person's agents' row (@yaks/dashboard/agents).
 *
 * A row's eid is derived from the person and the app it shows, so two
 * people's rows never meet.
 *
 * @module
 */
import { CHAT } from '@yaks/platform/directory-types'
import type { ChatAccess } from '@yaks/platform/directory-types'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { VocabDoc } from '@yaks/vocab'
import type { Stamp, Writers } from './stamps.ts'
import { refuse } from '@yaks/tools/arguments'
import type { MarkedApp } from '@yaks/platform/routes'
import spaceAppsJson from './vocab/space-apps.vocab.json' with { type: 'json' }

export let chatArgument: {
  type: string
  enum: string[]
  description: string
} = {
  type: 'string',
  enum: Object.keys(CHAT),
  description:
    'Who can use embedded Operator chat in this app. Off by default. A space owner can enable chat for signed-in people or anyone who can open the app. Chat uses the space’s model budget.',
}

export let chatAccess = (value: unknown): ChatAccess | undefined => {
  if (value == null) return
  if (typeof value == 'string' && Object.hasOwn(CHAT, value)) {
    return value as ChatAccess
  }
  throw refuse('arguments', `chat must be ${chatArgument.enum.join(', ')}`)
}

/** When something was written, by whom, and what they are called. */
export type Named = Stamp & { name?: string }

/** An app as the Apps page lists it. */
export type Listed = MarkedApp & {
  home?: boolean
  access?: string | null
  chat?: ChatAccess
  /** how it stands with the gallery, said to its owner */
  gallery?: string
  /** whether it was installed from the gallery */
  installed?: boolean
  /** how often it was opened in the last 30 days */
  visits?: number
  made?: Named | null
  deployed?: Named | null
}

let REPAIRS = '.appRepair.space='

/** Repair messages for the person reading the space’s app list. */
export let appRepairs = (space: string): string => REPAIRS + space

export let repairsSpace = (line: string): string | undefined =>
  line.startsWith(REPAIRS) ? line.slice(REPAIRS.length) : undefined

export let repairRows = (
  person: string,
  space: string,
  messages: ReadonlyMap<string, string>,
): Bundle[] =>
  [...messages].map(([app, says]) => ({
    entity: { eid: derivedEid(`app-repair|${person}|${app}`) },
    appRepair: { space, app, says },
  }))

let APPS = '.spaceApp.space='

/** The apps the Apps page of the space `eid` lists. */
export let spaceApps = (eid: string): string => APPS + eid

/** The space a `spaceApps` line asks about, or undefined for another line. */
export let listedSpace = (line: string): string | undefined =>
  line.startsWith(APPS) ? line.slice(APPS.length) : undefined

export let spaceAppsWords: VocabDoc = spaceAppsJson as VocabDoc

// A property the row has no word on is left out, as the graph keeps it.
let drop = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as T

/** The apps of the space `space` the page lists, as `person`'s rows. */
export let listedRows = (
  person: string,
  space: string,
  apps: Listed[],
): Bundle[] =>
  apps.map(({ eid, ...a }) => ({
    entity: { eid: derivedEid(`space-app|${person}|${eid}`) },
    spaceApp: drop({ space, app: eid, ...a }),
  }))

/** An app with a message about a repair affecting the viewer, if any. */
export type ListedApp = Listed & { repair?: string }

/** The apps of `space` that `rows` hold. */
export let listedOf = (
  rows: Bundle[],
  space: string,
  reports = rows,
): ListedApp[] => {
  let repairs = new Map<string, string>()
  for (let row of reports) {
    let r = row.appRepair as
      | { space: string; app: string; says: string }
      | undefined
    if (r?.space == space) repairs.set(r.app, r.says)
  }
  return rows.flatMap((r) => {
    let a = r.spaceApp as
      | (Omit<Listed, 'eid'> & { space: string; app: string })
      | undefined
    if (a?.space != space) return []
    let { space: _, app, ...rest } = a
    let repair = repairs.get(app)
    return [{ eid: app, ...rest, ...repair ? { repair } : {} }]
  })
}

/** What each writer the apps' stamps name is called. */
export let writersOf = (apps: Listed[]): Writers =>
  new Map(
    apps.flatMap((a) =>
      [a.made, a.deployed].flatMap((s) =>
        s?.by && s.name ? [[s.by, s.name] as const] : []
      )
    ),
  )

export { CHAT } from '@yaks/platform/directory-types'
export type { ChatAccess } from '@yaks/platform/directory-types'
