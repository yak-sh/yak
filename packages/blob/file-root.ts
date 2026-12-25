// An app owns one bucket prefix for its lifetime. Moving an old app records
// its existing prefix; new apps start under their identity. No bytes move.
export let ownedPrefix = (
  space: { store: string },
  app: { slug: string; files?: string | null },
): string => app.files ?? `${space.store}/${app.slug}`

export let rootedPrefix = (
  space: { store: string },
  app: { eid: string },
): string => `${space.store}/.apps/${app.eid}`

let bucketRoot = (
  space: { store: string },
  app: { slug: string; files?: string | null },
): string => ownedPrefix(space, app).split('/')[0]

export let releasesPrefix = (
  space: { store: string },
  app: { eid: string; slug: string; files?: string | null },
): string => `${bucketRoot(space, app)}/.releases/${app.eid}/`

export let declarationsPrefix = (
  space: { store: string },
  app: { eid: string; slug: string; files?: string | null },
): string => `${bucketRoot(space, app)}/.declarations/${app.eid}/`

export let prefixOf = (
  space: { store: string },
  app: { slug: string; source?: string | null; files?: string | null },
): string => app.source ?? ownedPrefix(space, app)
