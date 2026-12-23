// An app's copy of another's release: which release it takes, whether that one
// may run beside the space's own apps, and its files in the copy.
import { homesIn, releaseFiles, type Releasing } from './app-release.ts'
import { type Who } from './caller.ts'
import { type App, type Preview, type Space } from './directory-types.ts'
import { type Directory } from './directory.ts'
import { type Drafting } from './draft-files.ts'
import { DEMO } from './gallery-listings.ts'
import { ours } from './gallery-review.ts'
import { copying, taken, vetted } from './installs.ts'
import { heldWords, homed } from './manifest-words.ts'
import { VOCABS, withoutJoin } from './manifest.ts'
import { type Offered } from './purchases.ts'
import { filesAt } from './release-files.ts'
import { releaseMessage } from './release-record.ts'
import { addressed, crossed, type Files, type Version } from './versions.ts'
import { type Ledger } from './visits.ts'
import { anew, type Change, modifying, NEW } from './written.ts'
import { type Objects } from '@yaks/blob'
import { type Door } from '@yaks/durable-object/door'
import { type Clock } from '@yaks/fp'
import { type Bundle } from '@yaks/graph'
import { digest } from '@yaks/graph/sha256'
import { refuse } from '@yaks/tools/arguments'

/** What a host lends the tools that make an app, or take a release of
 * another's. */
export type Making = {
  /** the tool call being answered, whose writes share one draft */
  call?: string
  /** an app its caller paid for before its offer was withdrawn */
  sold?: Offered
  clock?: Clock
  release: () => Promise<Releasing>
  /** what writing a draft takes, over `directory` where it is given */
  drafting: (directory?: Directory) => Promise<Drafting>
  /** read the directory afresh after a write */
  renew: () => void
  /** hears the app a call made */
  entered?: (app: App) => void
  /** start the store of this name before it is asked anything */
  start: (store: string) => void
  /** the site a space's new apps are previews of, if any */
  previewing: (space: Space) => Preview | null
  /** the roles an app defines, as its store holds them */
  roles: (space: Space, app: App) => Promise<Bundle[]>
  /** where browsers' visits to published apps are kept */
  visits: Ledger
  /** the connections a copy asks for, as the app it came from has them */
  carried: (
    space: Space,
    copy: { eid: string; slug: string },
    source: string,
  ) => Promise<{ asks: Bundle[]; said: string }>
  /** record an app's releases from its Git history, with their messages */
  imported: (app: string) => Promise<unknown>
  /** note the first app a person made */
  first: () => Promise<void>
}

// Select the publication, rather than whatever its publisher currently serves.
// Older versions without a release source still have their pinned file bytes.
// The release an install copies: the published one, or, for an app of the
// demo space, an earlier one asked for. Elsewhere a release before
// publishing was never offered, so only the published one is.
export let installing = (
  offer: { space: Space; app: App },
  asked: unknown,
) => {
  let published = offer.app.published!.version
  if (asked == null) return published
  let version = Number(asked)
  if (offer.space.slug != DEMO) {
    throw refuse(
      'arguments',
      'version is only for the apps of the demo space; an install takes ' +
        'the published release',
    )
  }
  if (!Number.isInteger(version) || version < 1 || version > published) {
    throw refuse(
      'arguments',
      `version is a release from v1 to the published v${published}`,
    )
  }
  return version
}

// One of a publisher's releases (`theirs`, directory.ts `deploys`), by its
// version.
export let releaseAt = <V extends Version>(theirs: V[], number: number) => {
  let version = theirs.find((v) => v.version == number)
  if (!version) {
    throw refuse(
      'missing',
      `published version ${number} has no retained release`,
    )
  }
  return version
}

// The files a copy of a release takes.
export let offered = async (
  host: Pick<Releasing, 'raw' | 'git'>,
  version: Version,
) =>
  taken(
    version.tree
      ? await releaseFiles(host, version)
      : version.source
      ? await filesAt(host.raw, version.source)
      : version.files,
  )

export let copyMessage = async (
  directory: Pick<Directory, 'reread' | 'deploys'>,
  imported: Making['imported'],
  app: App,
  all: Version[],
  was: number,
  to: number,
  message: unknown,
) => {
  if (message != null) return releaseMessage(message)
  let releases = all.filter((v) => v.version > was && v.version <= to)
  if (releases.some((v) => !v.message?.trim())) {
    await imported(app.eid)
    directory.reread()
    releases = await directory.deploys(app, to)
  }
  let note = crossed(releases, was, to)
  return note.trim() ? note : undefined
}

// Whether `space` vets each of a publisher's releases (`theirs`) to run out
// of the sandbox (@yaks/platform/installs `vetted`, T-1857): the space's
// members and who made each release, read once.
export let vetting = async (
  directory: Pick<Directory, 'owners' | 'members' | 'authors' | 'platform'>,
  space: Space,
  from: { space: Space },
  theirs: Version[],
) => {
  let kin = from.space.eid == space.eid || await ours(directory, from.space)
  let [members, persons] = kin
    ? [new Set<string>(), new Map<string, string>()]
    : await Promise.all([
      directory.members(space).then((m) => new Set(m)),
      directory.authors(theirs.flatMap((v) => v.by ?? [])),
    ])
  return (v: Version) =>
    vetted(
      { reviewed: v.reviewed, author: v.by ? persons.get(v.by) : null },
      { kin, members },
    )
}

// The space's Operator is told for its owners that v`to` of `named` waits for
// review before their unsandboxed copy takes it (T-1899), once per held
// version: the notice's id names the copy and the version, so a later check
// tells nobody again.
export let heldBack = async (
  host: Pick<Releasing, 'directory' | 'tell'>,
  space: Space,
  app: App,
  named: string,
  to: number,
  at: number,
) => {
  for (let owner of await host.directory.owners(space)) {
    await host.tell(space, {
      to: owner,
      about: app.eid,
      subject: `${app.title || app.slug}: v${to} waits for review`,
      words: `A newer version of ${named}, v${to}, is waiting for review: ` +
        `${UNVETTED(space)}. ${app.title || app.slug} stays at v${at} and ` +
        'runs like your own apps until then. To take it now, put the app in ' +
        'the sandbox (app_set sandboxed: true) and update it; that is your ' +
        'choice.',
      id: `held|${app.eid}|${to}|${owner}`,
    })
  }
}

// What an install or an update says of a copy of a release nobody vetted.
export let UNVETTED = (space: Space) =>
  `yaks.app has not reviewed its code and nobody in ${space.slug} made it`

// A publication's source and completed build travel together, named by their
// shas, so an install copies no bytes. The copy earns its own history, and its
// uploaded blobs and store data stay its own. An update lands in a draft of
// its own, which the release after it takes, so a draft the installer holds is
// neither released with it nor written over. An install releases its files
// with no draft, and lands here only when that release fails.
export let copied = async (
  drafting: Drafting,
  call: string | undefined,
  from: Files,
  onto: { space: Space; app: App },
  who: Who,
  manifest: Change | null,
) => {
  let out = await modifying(
    drafting.raw,
    drafting.directory,
    onto.space,
    onto.app,
    who,
    (draft) => {
      let { changes, wrote, gone } = copying(from, draft.files)
      if (manifest) changes.push(manifest)
      return Promise.resolve({ changes, value: { wrote, gone } })
    },
    drafting.watching(onto.space, onto.app, who.person),
    anew(NEW, call),
  )
  return {
    ...out.value,
    draft: out.drafts.find((d) => d.eid == out.draft) ?? null,
  }
}

// The installable manifest. Joining is configured by the destination owner.
export let offeredWords = async (raw: Objects, files: Files) => {
  let file = VOCABS.find((path) => path in files)
  let bytes = file ? await raw.read(addressed(files[file])) : null
  if (file && !bytes) throw refuse('missing', `no blob for ${files[file]}`)
  if (!file || !bytes) return { file: 'vocab.json', source: null, change: null }
  let text = new TextDecoder().decode(bytes)
  let source = withoutJoin(text, file)
  if (source === text) return { file, source, change: null }
  let clean = new TextEncoder().encode(source)
  return {
    file,
    source,
    change: { path: file, bytes: clean, sha: await digest(source) },
  }
}

// Whether a manifest can land on this app at all, asked before anything moves
// (app_update). The same two rules a deploy holds it to, both of which throw
// rather than answer: a word another app in the space homes keeps that home's
// property types (vocab.ts `homed`), and this app's own properties keep the
// types their rows were written under (`grew`). Neither writes, so a refusal
// leaves the app exactly as it was — code included.
export let fits = async (
  host: Releasing,
  space: Space,
  app: App,
  store: Door,
  source: string,
  file: string,
  accepted: string[] = [],
) => {
  let [{ said, homes }, mine] = await Promise.all([
    homesIn(host, space, app.slug, app),
    store.consume(
      '/vocab',
      async (r) => r.ok ? host.words.meant(await r.json()) : {},
    ),
  ])
  let split = homed(
    host.words.unsaid(
      host.words.appDoc(source, file),
      heldWords(said.get(app.slug), mine),
      file,
      accepted,
    ),
    homes,
    !!app.installed,
  )
  host.words.grew(mine, split.mine)
}
