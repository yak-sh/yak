// What a space's apps keep when one they borrow words from is retired: each
// word goes to its first borrower (manifest.ts `rehome`). Only declarations
// move. The retired app's rows stay in its own store, for restoring.
import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import type { App, Space } from '@yaks/platform/directory-types'
import { sandboxed } from '@yaks/platform/installs'
import { ranked } from '@yaks/platform/platform-helpers'
import type { VocabDoc } from '@yaks/vocab'
import { caught } from '@yaks/workerd/defects'
import type { Declaration } from './declaration.ts'
import { handed, rehome } from './manifest.ts'
import { componentsOf } from './manifest-words.ts'

/** What a host lends {@link rehomed}. */
export type Retiring = {
  /** every app of the space, the retiring one among them */
  apps: () => Promise<App[]>
  /** what an app's serving release declared */
  declared: (app: App) => Promise<Declaration>
  /** the words an app borrows, and the app each lives in */
  uses: (app: App) => Promise<Record<string, string>>
  /** the manifest an app's release shipped, borrowed words and all */
  released: (app: App) => Promise<VocabDoc>
  /** keep a borrower's new declaration under the name `release` */
  redeclare: (
    app: App,
    release: string,
    declaration: Declaration,
    uses: Record<string, string>,
  ) => Promise<void>
}

/** The directory patches that select each borrower's new declaration beside
 * the retiring app's delete: none where nothing of its is borrowed. A use must
 * outlive its home, so the declarations are kept before the home leaves. */
export let rehomed = async (
  space: Space,
  app: App,
  host: Retiring,
): Promise<Bundle[]> => {
  if (sandboxed(app) || !app.version && !app.declaration) return []
  let unread = (request: string, one: App) => (error: unknown) => {
    caught(error, { request, space: space.slug, app: one.slug })
    return null
  }
  let home = await host.declared(app)
    .catch(unread('read retiring declaration', app))
  // A readable, empty declaration has nothing to move. A missing declaration
  // can still have borrowers whose releases tell us what they used.
  if (home?.vocab && !componentsOf([home.vocab]).length) return []
  let peers = ranked(await host.apps()).filter((one) =>
    one.eid != app.eid && !one.trashed && !sandboxed(one) && one.version
  )
  let users = (await Promise.all(peers.map(async (one) => ({
    app: one,
    uses: await host.uses(one),
  })))).filter(({ uses }) => Object.values(uses).includes(app.slug))
  if (!users.length) return []
  let words = await handed(
    app.slug,
    { ...home?.vocab?.$defs },
    users,
    ({ app: one }) =>
      host.released(one)
        .catch(unread('recover borrowed declaration', one)),
  )
  let borrowers = await Promise.all(users.map(async ({ app, uses }) => ({
    app,
    slug: app.slug,
    uses,
    ...await host.declared(app),
  })))
  let patches: Bundle[] = [{
    entity: { eid: app.eid },
    $was: {
      app: {
        declaration: token(app.declaration),
        source: token(app.source),
      },
    },
  }]
  for (
    let { app: one, uses, vocab, tools } of rehome(app.slug, words, borrowers)
  ) {
    let release = crypto.randomUUID()
    await host.redeclare(one, release, { vocab, tools }, uses)
    patches.push({
      entity: { eid: one.eid },
      app: { declaration: release },
      $was: {
        app: {
          declaration: token(one.declaration),
          source: token(one.source),
        },
        trashed: { at: null },
      },
    })
  }
  return patches
}
