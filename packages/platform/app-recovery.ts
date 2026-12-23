import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import {
  broke,
  type Hit,
  said,
  same,
  trackedHit,
  where,
} from '@yaks/tracker/app-hit'
import { short } from '@yaks/id'
import type { App, Shown, Space } from './directory-types.ts'
import { recoveryBrief } from './operator-brief.ts'

/** The tags a break records of a preview link that served it
 * (`AppInfo.shows`): `served: preview`, and the draft it showed. A break
 * without them came from the live app. */
/// previewTags({ draft: 'd' }) -> { served: 'preview', draft: 'd' }
/// previewTags({ version: 3 }) -> { served: 'preview' }
/// previewTags(undefined) -> {}
export let previewTags = (shown?: Shown): Record<string, string> =>
  shown
    ? { served: 'preview', ...'draft' in shown ? { draft: shown.draft } : {} }
    : {}

/** The release a preview link showed, by version: none for a draft. */
/// shownVersion({ version: 3 }) -> 3
/// shownVersion({ draft: 'd' }) -> null
export let shownVersion = (shown?: Shown): number | null =>
  shown && 'version' in shown ? shown.version : null

let repairId = (scope: string, app: string, hit: Hit) =>
  derivedEid(
    JSON.stringify(['operator-fix', scope, app, same(hit), broke(hit).version]),
  )

type Directory = {
  appAt: (eid: string) => Promise<{ space: Space; app: App } | null>
  owners: (space: Space) => Promise<string[]>
}

let request = (space: Space, app: App, hit: Hit, id: string) => {
  let { version, file, preview, draft } = broke(hit)
  return {
    say: recoveryBrief({
      app: app.slug,
      space: space.slug,
      message: said(hit),
      at: where(hit),
      version,
      file,
      error: short(hit.entity.eid),
      preview,
      draft,
    }),
    request: { channel: 'error', app: app.eid, about: hit.entity.eid },
    options: { id },
  }
}

// The Operator stores the request id. This cache only saves repeat trips
// during a crash loop. Never remember a request until the Operator accepts it.
let accepted = new Set<string>()

/** Send each distinct failure of a release to the space that owned it.
 * Throwing leaves delivery to the queue, including after a lost reply. */
export let repair = async (
  scope: string,
  reports: Bundle[],
  directory: Directory,
  testSpace: (space: Space) => Promise<boolean>,
  receive: (
    space: Space,
    person: string,
    ask: ReturnType<typeof request>,
  ) => Promise<unknown>,
): Promise<void> => {
  let targets = new Map<string, ReturnType<Directory['appAt']>>()
  let owner: string | undefined
  for (let row of reports) {
    let app = String((row.during as Comp).app)
    let hit = trackedHit(row)
    let id = repairId(scope, app, hit)
    if (accepted.has(id)) continue
    if (!targets.has(app)) targets.set(app, directory.appAt(app))
    let target = await targets.get(app)
    if (
      !target || target.space.eid != scope || target.space.trashed ||
      target.app.trashed
    ) continue
    if (!owner) {
      if (await testSpace(target.space)) return
      owner = (await directory.owners(target.space))[0]
      if (!owner) throw Error('App repair needs a space owner')
    }
    await receive(
      target.space,
      owner,
      request(target.space, target.app, hit, id),
    )
    if (accepted.size > 1000) accepted.clear()
    accepted.add(id)
  }
}

export const FIXED = 'The problem you ran into is fixed.'
export const FIXING = 'Your Operator saw the problem and is fixing it.'

// Only the Operator knows whether a repair is underway. Only a verified fix
// (including one in the platform) warrants telling a person it's fixed.
export let repairMessages = async (
  scope: string,
  recent: Bundle[],
  working: (ids: string[]) => Promise<string[]>,
): Promise<Map<string, string>> => {
  let latest = new Map<string, Bundle>()
  for (let row of recent) {
    let app = String((row.during as Comp).app)
    if (!latest.has(app)) latest.set(app, row)
  }
  let messages = new Map<string, string>()
  let open = new Map<string, string>()
  for (let [app, row] of latest) {
    if (!row.archived) {
      open.set(repairId(scope, app, trackedHit(row)), app)
      continue
    }
    let reason = String((row.archived as Comp).reason ?? '')
    if (reason == 'Fixed' || reason.startsWith('Fixed by yaks.app')) {
      messages.set(app, FIXED)
    }
  }
  if (open.size) {
    for (let id of await working([...open.keys()])) {
      let app = open.get(id)
      if (app) messages.set(app, FIXING)
    }
  }
  return messages
}
