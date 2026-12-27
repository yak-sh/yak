// The deploy history as A repository, held end to end over testing.ts's
// stand-in: a real directory, a real object store beside it, and real bytes in
// the bucket. What is pinned is the four promises a clone depends on — a deploy
// makes one commit, its tree is the manifest, the next deploy follows the last
// one and moves the branch, and the sweep fills a hole without making a second
// commit where there is already one.
//
// It goes through `record()` (release-record.ts) rather than calling the effect,
// because the whole claim is that a deploy mints a commit: the plugin list, the
// registration, the cross-store write and the vocabulary all have to be right
// for this file to pass.
import { lentStore } from '@yaks/platform/hosted-children'
import { gitLoan, recordingIn } from '@yaks/directory/directory-git'
import { line } from '@yaks/query'
import type { Comp } from '@yaks/graph'
import { clock, test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertNotEquals,
  assertObjectMatch,
  assertStringIncludes,
} from '@std/assert'
import { MAIN, refEid, treeEntries } from '@yaks/git'
import { r2Objects, r2RawObjects } from '@yaks/platform/bucket'
import { directory } from './directory.ts'
import * as dirPart from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { GIT, GIT_STORE } from '@yaks/store/door'
import { storeOf } from './speaks.ts'
import type { Env } from './env.ts'
import { held } from '@yaks/directory/directory-git'
import {
  atCommit,
  backfilled,
  BODY,
  draftCommit,
  indexManifests,
  prepared,
  refAt,
  spaceCommit,
} from '@yaks/git/app-source'
import { platform } from './testing.ts'
import { recording } from './probe.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import type { Who } from '@yaks/platform/caller'
import { record } from '@yaks/release/release-record'
import { pins } from '@yaks/platform/versions'
import { digest } from '@yaks/graph/sha256'
import { mint } from '@yaks/graph/identity'
import { drafting, type Written } from '@yaks/release/written'

let ADA = 'a0000000-0000-4000-8000-0000000000ad'
let by = { 'x-yak-person': ADA, 'x-yak-role': 'owner' }
let WHO: Who = { person: ADA, role: 'owner' }

let utf8 = new TextEncoder()
let text = new TextDecoder()

// A space with an app in it, and the two doors this file reads through: the
// directory, and the git object store beside it.
let standing = async (env: Env) => {
  let dir = directory({ fetch: (r: Request) => dirPart.fetch(r, env) })
  await dir.apply({
    entities: [
      { entity: { eid: ADA }, person: {}, doc: { title: 'Ada' } },
      {
        entity: { eid: '$space' },
        doc: { title: 'ada' },
        space: { slug: 'ada', store: 'ada' },
      },
      {
        entity: { eid: '$app' },
        doc: { title: 'Recipes' },
        app: {
          slug: 'recipes',
          space: '$space',
          version: 0,
          access: 'public',
          store: 'ada/recipes.aaa111',
        },
      },
    ],
  }, by)
  let space = (await dir.space('ada'))! as Space
  let app = (await dir.app(space, 'recipes'))! as App
  return {
    dir,
    space,
    app,
    // The directory as @yaks/git/app-source reads one, and the object store's own door.
    platform: held(meta(env)),
    git: metaOf(storeOf(env.STORE, GIT)),
  }
}

// The first platform a runtime opens builds the deployed directory's image and
// loads the modules a release reaches, about a second that would otherwise
// land on whichever case runs first. Pay it as the file loads.
await standing(platform('git warm').env)

// One release: the files in the bucket where a deploy pins them, then the row
// that says the version happened — which owes the effect, run once the write
// has answered.
let deploy = async (
  { env, settled }: ReturnType<typeof platform>,
  app: App,
  version: number,
  files: Record<string, string>,
  message?: string,
  // Whether the release writes its commits itself, as app_deploy's do,
  // rather than leaving them to the effect its row owes.
  inline = false,
) => {
  let dir = directory({ fetch: (r: Request) => dirPart.fetch(r, env) })
  let blobs = r2Objects(env.BLOBS)
  let manifest: Record<string, string> = {}
  for (let [path, body] of Object.entries(files)) {
    let bytes = utf8.encode(body)
    let sha = await digest(bytes)
    manifest[path] = sha
    await pins(blobs).put(sha, bytes)
  }
  // Each deploy is a new request; record guards the snapshot it was given.
  let space = (await dir.space('ada'))!
  let current = (await dir.app(space, app.slug))!
  await record(dir, WHO, current, version, manifest, '', {
    message,
    ...inline ? { git: recordingIn(lentStore(env), () => meta(env)) } : {},
  })
  await settled()
  return manifest
}

// A committed object's own bytes, read back from where @yaks/git put them.
let bodyOf = async (env: Env, git: ReturnType<typeof metaOf>, oid: string) => {
  let [row] = await git.query(line`.entity.eid=${oid}`)
  assert(row, `no object ${oid}`)
  let sha = (row.blob as { sha: string }).sha
  let bytes = await r2Objects(env.BLOBS).read(BODY + sha)
  assert(bytes, `no bytes for ${oid}`)
  return { row, bytes, body: text.decode(bytes) }
}

// What the app's branch points at right now, read the way the serving half
// will read it.
let headOf = (env: Env, app: App) => refAt(held(meta(env)), app.eid)

test('one canonical space commit can release two app subtrees', async () => {
  let p = platform('space repository')
  let { env } = p
  let { app, space, platform: dir } = await standing(env)
  let pantry = mint()
  await dir.write([{
    entity: { eid: pantry },
    app: { slug: 'pantry', space: space.eid, version: 0, access: 'public' },
  }])
  let store = pins(r2Objects(env.BLOBS))
  let message = 'Share the recipe name between the recipe list and the pantry.'
  let splits = await Promise.all([app.eid, pantry].map(async (id, i) => {
    let text = utf8.encode(`page ${i}`)
    let sha = await digest(text)
    await store.put(sha, text)
    let release = mint()
    let split = await prepared(gitLoan(lentStore(env))!, dir, {
      eid: release,
      app: id,
      version: 1,
      files: { 'index.html': sha },
      at: '2026-11-30T00:00:00Z',
      by: null,
      message,
    }, null)
    return { id, release, split, sha }
  }))
  let merged = await spaceCommit(
    gitLoan(lentStore(env))!,
    dir,
    splits[0].split,
    [
      splits[1].split,
    ],
  )
  await dir.write([
    ...merged.rows,
    ...splits.map(({ id, release, split }) => ({
      entity: { eid: release },
      deploy: {
        app: id,
        version: 1,
        commit: merged.sha,
        app_commit: split.sha,
        tree: split.tree.oid,
      },
    })),
  ])
  assertEquals(await refAt(dir, space.eid), merged.sha)
  assertEquals(await atCommit(gitLoan(lentStore(env))!, merged.sha), {
    'apps/recipes/index.html': splits[0].sha,
    'apps/pantry/index.html': splits[1].sha,
  })
  for (let { id, split, sha } of splits) {
    assertEquals(await refAt(dir, id), split.sha)
    assertEquals(await atCommit(gitLoan(lentStore(env))!, split.sha), {
      'index.html': sha,
    })
  }
})

// A release the Operator put out is written as the space (@yaks/operator/operator-runtime
// `opened`), and its commit is authored by the Operator's name, as every page
// says it (stamps.ts `writerName`), never the space's title, which a
// personal space takes from its person.
test("an Operator's release is authored by the Operator, not its space's title", async () => {
  let { env } = platform('operator author')
  let { app, space, platform: dir } = await standing(env)
  await dir.write([{ entity: { eid: space.eid }, operator: { name: 'Elihu' } }])
  let page = utf8.encode('page')
  let sha = await digest(page)
  await pins(r2Objects(env.BLOBS)).put(sha, page)
  let split = await prepared(gitLoan(lentStore(env))!, dir, {
    eid: mint(),
    app: app.eid,
    version: 1,
    files: { 'index.html': sha },
    at: '2026-12-05T00:00:00Z',
    by: space.eid,
    message: 'Show the recipes.',
  }, null)
  assertEquals(split.author.name, 'Elihu')
})

// Every commit about this app's deploys, and what each follows — the chain a
// clone walks, read from the directory and the object store together.
let chain = async (env: Env, git: ReturnType<typeof metaOf>, app: App) => {
  let out: { oid: string; parent: string | null; message: string }[] = []
  for (let d of await meta(env).query(line`.deploy.app=${app.eid}`)) {
    let [c] = await meta(env).query(
      (d.deploy as Comp)?.app_commit
        ? line`.entity.eid=${String((d.deploy as Comp).app_commit)}&.commit`
        : line`.commit.target=${d.entity.eid}`,
    )
    if (!c) continue
    let { body } = await bodyOf(env, git, c.entity.eid)
    out.push({
      oid: c.entity.eid,
      parent: body.match(/^parent ([0-9a-f]{40})$/m)?.[1] ?? null,
      message: (c.commit as { message: string }).message,
    })
  }
  return out
}

test('a deploy mints one commit whose tree is the manifest', async () => {
  let p = platform('a probe secret')
  let { env } = p
  let { app, git } = await standing(env)
  let manifest = await deploy(p, app, 1, {
    'index.html': '<h1>hi</h1>\n',
    'lib/app.js': 'export let go = () => 1\n',
    'worker.js': 'export default {}\n',
    'wrangler.jsonc': '{ "vars": { "fixture": "private" } }\n',
    'NOTES.md': 'Private deployment notes\n',
    'seed.yml': '[]\n',
  })

  let head = await headOf(env, app)
  assert(head, 'the branch stands at a commit')
  let { row, body } = await bodyOf(env, git, head)
  assertEquals((row.gitobj as { type: string }).type, 'commit')
  assert(row.entity.archetype, 'Git objects carry derived classification')
  const shapes = await git.query('.archetype')
  assert(shapes.some((b) => b.entity.eid == row.entity.archetype))
  const [ref] = await meta(env).query(line`.ref.app=${app.eid}`)
  assert(ref.entity.archetype, 'directory refs carry derived classification')
  let [commit] = await meta(env).query(line`.commit&.entity.eid=${head}`)
  assertEquals(Object.keys(commit.commit as object).sort(), [
    'message',
    'repo',
    'target',
  ])
  let repo = (commit.commit as { repo: string }).repo
  let [repository] = await meta(env).query(
    line`.entity.eid=${repo}&?repository`,
  )
  let origin = (repository.repository as { origin: string }).origin
  assert(
    origin.startsWith('https://'),
    'the repository retains its clone address',
  )
  assertNotEquals(repo, origin, 'a clone address is not an entity identity')
  assertEquals(
    (await meta(env).query(line`.commit.repo.repository.origin=${origin}`)).map(
      (
        b,
      ) => b.entity.eid,
    ),
    [head],
  )
  // The platform signed it; the person who deployed authored it, under the
  // pseudonymous address a public history gets until somebody opts out of it.
  assert(body.includes(`author Ada <${ADA}@users.yaks.app>`), body)
  assert(body.includes('committer yaks.app <git@yaks.app>'), body)
  assert(body.endsWith('deploy 1\n'), body)

  // The tree is the manifest: one entry per top-level name, the blob under
  // `index.html` named by the very bytes the deploy pinned.
  let tree = body.match(/^tree ([0-9a-f]{40})$/m)![1]
  let entries = treeEntries((await bodyOf(env, git, tree)).bytes)
  assertEquals(
    entries.map((e) => e.name).sort(),
    [
      'NOTES.md',
      'index.html',
      'lib',
      'seed.yml',
      'worker.js',
      'wrangler.jsonc',
    ],
  )
  let page = entries.find((e) => e.name == 'index.html')!
  let [blob] = await git.query(
    line`.entity.eid=${page.oid}`,
  )
  assertEquals((blob.blob as { sha: string }).sha, manifest['index.html'])
})

test('a release that says what it changed commits with those words', async () => {
  let p = platform('a probe secret')
  let { app, git } = await standing(p.env)
  let said = 'Sorts recipes newest first\n\nThe person kept scrolling to ' +
    "find this week's."
  await deploy(p, app, 1, { 'index.html': '<h1>hi</h1>\n' }, said)
  let { body } = await bodyOf(p.env, git, (await headOf(p.env, app))!)
  assert(body.endsWith(`\n\n${said}\n`), body)
})

// Every store notes its own breaks where it notes an app's (graph.ts
// `#broke`), through the kernel's door, and the git store is one of them.
test('the git object store can write down a break of its own', async () => {
  let { env } = platform('a probe secret')
  let git = metaOf(storeOf(env.STORE, GIT))
  let [noted] = await git.apply([{
    entity: { eid: crypto.randomUUID() },
    exception: {
      type: 'Error',
      value: 'it broke',
    },
  }], KERNEL)
  assertObjectMatch(noted, { exception: { value: 'it broke' } })
})

// The queries the git object store is asked from now on.
let asked = (env: Env) => {
  let queries: string[] = []
  let ns = env.STORE!
  env.STORE = {
    ...ns,
    get: (id) => {
      let store = ns.get(id)
      return String(id) != GIT_STORE ? store : {
        fetch: (r: Request) => {
          queries.push(new URL(r.url).searchParams.get('q') ?? '')
          return store.fetch(r)
        },
      }
    },
  }
  return queries
}

test('a cold draft skips Git tree walks when its commits are indexed', async () => {
  let p = platform('a probe secret')
  let { env } = p
  let { app } = await standing(env)
  let live = await deploy(
    p,
    app,
    1,
    {
      'index.html': 'live',
      'keep.txt': 'keep from live',
      'lib/a.js': 'shared subtree',
    },
    'live',
    true,
  )
  let commit = await headOf(env, app)
  assert(commit)
  let id = mint(), at = '2026-12-01T00:00:00Z'
  let body = utf8.encode('edited')
  let edited = await digest(body)
  await pins(r2Objects(env.BLOBS)).put(edited, body)
  let tip = await draftCommit(
    gitLoan(lentStore(env))!,
    id,
    {
      'index.html': edited,
      'lib/a.js': live['lib/a.js'],
    },
    at,
    commit,
    live,
  )
  let raw = r2RawObjects(env.BLOBS)
  let rows: Written[] = [{
    eid: mint(),
    draft: id,
    path: 'index.html',
    sha: edited,
    was: live['index.html'],
    size: body.length,
    at,
    by: ADA,
  }]
  let read = async () => {
    // Use the same object store but none of the warmed commit manifests.
    let cold = { ...env }
    let queries = asked(cold)
    let draft = await drafting(
      raw,
      {
        git: gitLoan(lentStore(cold)),
        written: () => Promise.resolve(rows),
      },
      { ...app, commit },
      {
        eid: id,
        base: 0,
        by: ADA,
        via: null,
        at,
        previewed: null,
        branch: null,
        commit: tip.sha,
      },
    )
    assertEquals(draft.files, { ...live, 'index.html': edited })
    assertEquals(draft.rows, rows)
    assertEquals(draft.unreleased, true)
    return queries
  }
  assertEquals(await read(), [])
  // Commits from before the index still work. The first read walks their
  // shared trees in a batch and saves each manifest for the next isolate.
  await raw.delete([commit, tip.sha].map((sha) => BODY + 'manifest-' + sha))
  let queries = await read()
  let roots = queries.filter((q) => q.includes('.gitobj.type=commit'))
  assertEquals(roots.length, 1)
  assertStringIncludes(roots[0], commit)
  assertStringIncludes(roots[0], tip.sha)
  // One query per tree level, not a walk for each commit.
  assertEquals(queries.length, 4)
  assertEquals(await read(), [])
})

test("a cold isolate names a draft commit's parent from the index", async () => {
  let p = platform('a probe secret')
  let { env } = p
  let { app } = await standing(env)
  let live = await deploy(p, app, 1, { 'index.html': 'live' }, 'live', true)
  let commit = await headOf(env, app)
  assert(commit)
  await p.settled()
  let body = utf8.encode('edited')
  let edited = await digest(body)
  await pins(r2Objects(env.BLOBS)).put(edited, body)
  // Another isolate: the same stores, none of this one's remembered commits.
  let cold = { ...env }
  let queries = asked(cold)
  let draft = await drafting(
    r2RawObjects(env.BLOBS),
    { git: gitLoan(lentStore(cold)), written: () => Promise.resolve([]) },
    { ...app, commit },
    null,
  )
  assertEquals(draft.files, live)
  let tip = await draftCommit(
    gitLoan(lentStore(cold)),
    mint(),
    { 'index.html': edited },
    '2026-12-01T00:00:00Z',
    commit,
    live,
  )
  let { body: made } = await bodyOf(
    env,
    metaOf(storeOf(env.STORE, GIT)),
    tip.sha,
  )
  assertEquals(made.match(/^parent ([0-9a-f]{40})$/m)?.[1], commit)
  // The parent's ids came with its manifest: its commit row and its keys are
  // never asked for.
  let parent = queries.filter((q) =>
    q.includes(commit) &&
    (q.includes('.key.of') || q.includes('.gitobj.type=commit'))
  )
  assertEquals(parent, [])
})

test('the next deploy follows the last one and moves the branch', async () => {
  let p = platform('a probe secret')
  let { env } = p
  let queries = asked(env)
  let { app, git } = await standing(env)
  let lib = { 'lib/a.js': 'a\n', 'lib/b.js': 'b\n' }
  await deploy(p, app, 1, { 'index.html': 'one\n', ...lib })
  let first = await headOf(env, app)
  queries.length = 0
  let manifest = await deploy(p, app, 2, { 'index.html': 'two\n', ...lib })
  let second = await headOf(env, app)
  // The files the object store is asked to name by their bytes.
  let named = queries.flatMap((q) =>
    q.match(/blob\.sha=([0-9a-f,]+)/)?.[1].split(',') ?? []
  )

  assert(first && second && first != second, 'the branch moved')
  let { body } = await bodyOf(env, git, second)
  assertEquals(body.match(/^parent ([0-9a-f]{40})$/m)?.[1], first)
  // A release names only what it changed: the directory that stood is the
  // tree it was, and its files are not looked up again.
  assertEquals(named, [manifest['index.html']])
  let lib0 = async (commit: string) => {
    let tree = (await bodyOf(env, git, commit)).body.match(/^tree (\S+)$/m)![1]
    let entries = treeEntries((await bodyOf(env, git, tree)).bytes)
    return entries.find((e) => e.name == 'lib')!.oid
  }
  assertEquals(await lib0(second), await lib0(first))
})

test('the next release in a process reads nothing of the space commit it made', async () => {
  let p = platform('a probe secret')
  let { env } = p
  let queries = asked(env)
  let { app, space, git, platform: dir } = await standing(env)
  await deploy(p, app, 1, { 'index.html': 'one\n' }, 'One.', true)
  let made = (await refAt(dir, space.eid))!
  let tree = (await bodyOf(env, git, made)).body.match(/^tree (\S+)$/m)![1]
  queries.length = 0
  await deploy(p, app, 2, { 'index.html': 'two\n' }, 'Two.', true)

  let next = (await bodyOf(env, git, (await refAt(dir, space.eid))!)).body
  assertEquals(next.match(/^parent (\S+)$/m)?.[1], made)
  assertEquals(queries.filter((q) => q.includes(made) || q.includes(tree)), [])
})

test('the Git wake answers before importing retained releases, once', async () => {
  let { purged, PURGER } = recording()
  await using p = platform('a probe secret', { PURGER })
  let { env } = p
  let { app, space, git, platform: dir } = await standing(env)
  let note = 'Update the home page.\n\nThe new service hours are in effect.'
  for (let v of [1, 2, 3]) {
    await deploy(
      p,
      app,
      v,
      { 'index.html': `v${v}\n` },
      v == 2 ? note : undefined,
    )
  }
  let full = await chain(env, git, app)
  assertEquals(full.length, 3)

  // The hole a deploy from before any of this leaves, and the hole a failed
  // effect leaves, are the same hole: the deploys stand, nothing says they
  // were committed. The objects stay — they are named by their own bytes.
  purged.length = 0
  let [removed] = await dir.write([
    { entity: { eid: refEid(app.eid, MAIN) }, ref: null },
  ])
  assert(removed.tombstone)
  assertEquals(purged, [])
  await dir.write([
    ...full.map((c) => ({ entity: { eid: c.oid }, commit: null })),
    { entity: { eid: app.eid }, app: { slug: null } },
  ])
  assertEquals((await chain(env, git, app)).length, 0)
  await p.settled()
  purged.length = 0

  let committed = false
  let firstPass = {
    ...dir,
    write: async (rows: Parameters<typeof dir.write>[0]) => {
      let result = await dir.write(rows)
      if (rows.some((row) => (row.deploy as Comp | undefined)?.commit)) {
        committed = true
      }
      return result
    },
  }
  assertEquals(
    await backfilled(gitLoan(lentStore(env))!, firstPass, () => committed),
    1,
  )
  assertEquals((await chain(env, git, app)).length, 1)

  let queued = () => dir.read(line`.effect.handler=git_backfill`)
  let fire = async (at: number) => {
    // Hold the alarm while the firing request answers.
    env.CLOCK = clock(at)
    try {
      await dir.write([{
        entity: { eid: 'yak-git' },
        fired: { at: new Date(at).toISOString() },
      }])
      assertEquals((await queued()).length, 1)
    } finally {
      env.CLOCK = undefined
    }
    await p.settled()
  }
  let fired = Date.now()
  await fire(fired)
  let again = await chain(env, git, app)
  assertEquals(again.length, full.length)
  assertStringIncludes(
    again[0].message,
    '[Generated from historical file changes]',
  )
  assertStringIncludes(again[1].message, note)
  assertStringIncludes(again[2].message, 'Changed index.html.')
  assertEquals(again[0].parent, null)
  assertEquals(again[1].parent, again[0].oid)
  assertEquals(again[2].parent, again[1].oid)
  assertEquals(await headOf(env, app), again[2].oid)
  assertEquals(purged, [])
  let head = await refAt(dir, space.eid)
  assert(head)
  assertEquals(Object.keys(await atCommit(gitLoan(lentStore(env))!, head)), [
    `apps/~${app.eid}/index.html`,
  ])

  // A later firing also queues the effect. Already imported releases keep
  // their commit chain.
  await fire(fired + 1)
  assertEquals(await chain(env, git, app), again)
})

test('the git sweep keeps the manifest of a commit an app serves', async () => {
  let p = platform('a probe secret')
  let { env } = p
  let { app } = await standing(env)
  let live = await deploy(p, app, 1, { 'index.html': 'live' }, 'live', true)
  let commit = await headOf(env, app)
  assert(commit)
  let raw = r2RawObjects(env.BLOBS)
  // A commit made before the index, or whose keeping was cut off.
  await raw.delete(BODY + 'manifest-' + commit)
  let dir = held(meta(env))
  assertEquals(await indexManifests(gitLoan(lentStore(env))!, dir), 1)
  assertEquals(
    JSON.parse(text.decode((await raw.read(BODY + 'manifest-' + commit))!)),
    live,
  )
  // Kept once: the next pass has nothing to do.
  assertEquals(await indexManifests(gitLoan(lentStore(env))!, dir), 0)
})
