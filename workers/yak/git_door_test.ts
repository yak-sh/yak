// Which app a repository is and who is cloning it, through the in-memory
// door. Its addresses, refusals and protocol are covered through @yaks/git's
// own interface (door_test.ts, http_test.ts).
import { childrenOf, lentStore, PLATFORM_OBJECT } from './machine.ts'
import { DIRECTORY } from '@yaks/platform/names'
import { gitLoan, recordingIn } from '@yaks/directory/directory-git'
import { test, until } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { effectInvocation } from '@yaks/effects'
import type { Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import { r2Objects, r2RawObjects } from '@yaks/platform/bucket'
import { directory, releaseOf } from './directory.ts'
import { keepDeclaration } from './declaration.ts'
import * as dirPart from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { doomed, erase, erased, trash } from './erase.ts'
import { derivedEid } from '@yaks/graph/identity'
import { effects } from '@yaks/git/effects'
import { gitRuns } from '@yaks/release/git-runs'
import { collectGit, rehearsed, standingRoots } from '@yaks/git/app-collect'
import { objects as objectReader } from '@yaks/git'
import { reached } from '@yaks/git/collect'
import { answer } from './git_door.ts'
import { ledger, mint } from '@yaks/identity/grants'
import { deployDirectory, platform } from './testing.ts'
import type { Who } from './session.ts'
import { record } from '@yaks/release/release-record'
import { pins } from '@yaks/platform/versions'
import { unpruned } from '@yaks/git/app-history'
import { digest } from '@yaks/graph/sha256'
import {
  commitBody,
  commitParts,
  concat,
  DELIM,
  DIR,
  FILE,
  FLUSH,
  MAIN,
  mark,
  type Obj,
  oid,
  pack,
  pkt,
  refEid,
  treeBody,
  treeEntries,
} from '@yaks/git'
import { held } from '@yaks/directory/directory-git'
import {
  bodies,
  BODY,
  heldInGit,
  importReleases,
  pruneGit,
  refAt,
  refreshSpacePack,
} from '@yaks/git/app-source'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { GIT } from '@yaks/store/door'
import { meta } from './speaks.ts'
import gitWorker from './git/index.ts'
import { storeOf } from './speaks.ts'
import { retryEffects } from '@yaks/store/write-log'
import { unpack } from '../../packages/git/unpack.ts'

let ADA = 'a0000000-0000-4000-8000-0000000000ad'
let BEN = 'b0000000-0000-4000-8000-0000000000be'
let SECRET = 'a probe secret'
let by = { 'x-yak-person': ADA, 'x-yak-role': 'owner' }
let WHO: Who = { person: ADA, role: 'owner' }
let utf8 = new TextEncoder()

// A space with one app in it, at the access mode this test is about. Ada owns
// the space, which is what a credential of hers has to find to reach a private
// app; Ben is a person of the platform with no seat here at all.
let dirOf = (env: Env) =>
  directory({ fetch: (r: Request) => dirPart.fetch(r, env) })
let standing = async (env: Env, access: string, trashed = false) => {
  let dir = dirOf(env)
  await dir.apply({
    entities: [
      { entity: { eid: ADA }, person: {}, doc: { title: 'Ada' } },
      { entity: { eid: BEN }, person: {}, doc: { title: 'Ben' } },
      {
        entity: { eid: '$space' },
        doc: { title: 'ada' },
        space: { slug: 'ada', store: 'ada' },
      },
      {
        entity: { eid: '$seat' },
        member: { space: '$space', person: ADA, role: 'owner' },
      },
      {
        entity: { eid: '$app' },
        doc: { title: 'Recipes' },
        app: {
          slug: 'recipes',
          space: '$space',
          version: 0,
          access,
          store: 'ada/recipes.aaa111',
        },
        ...(trashed
          ? { trashed: { at: '2026-09-09T00:00:00Z', by: ADA } }
          : {}),
      },
    ],
  }, by)
  let space = (await dir.space('ada'))! as Space
  return { dir, space, app: (await dir.app(space, 'recipes'))! as App }
}

// One release, the way a deploy makes one: the bytes pinned, then the row that
// says the version happened — which owes the commit, minted once the write has
// answered.
let deploy = async (
  { env, settled }: ReturnType<typeof platform>,
  app: App,
  version: number,
  files: Record<string, string>,
  canonical = false,
  message = 'Update the recipes page.',
) => {
  let dir = directory({ fetch: (r: Request) => dirPart.fetch(r, env) })
  let manifest: Record<string, string> = {}
  for (let [path, body] of Object.entries(files)) {
    let bytes = utf8.encode(body)
    manifest[path] = await digest(bytes)
    await pins(r2Objects(env.BLOBS)).put(manifest[path], bytes)
  }
  let space = (await dir.space('ada'))!
  let current = (await dir.app(space, app.slug))!
  await record(
    dir,
    WHO,
    current,
    version,
    manifest,
    '',
    canonical
      ? {
        git: recordingIn(lentStore(env), () => meta(env)),
        message,
      }
      : {},
  )
  await settled()
}

// The Git door receives the whole hostname path, without its query.
let asked = (env: Env, address: string, headers: HeadersInit = {}) => {
  let url = new URL(`https://ada.yaks.app${address}`)
  let req = new Request(url, { headers })
  // What index.ts hands a door: the path, never the query beside it.
  return answer({ env, req, path: url.pathname, space: 'ada' })
}

// A grant of this person's, as `yak login` writes one down: the token the door
// takes as a Basic password, and the credential a `git clone` URL carries.
let tokenFor = async (env: Env, person: string) =>
  (await mint(SECRET, ledger(env.OAUTH_KV, dirOf(env))!, { person })).token

// The credential git sends once it has been challenged. The username is
// decoration — the door reads the password.
let basic = (token: string) => ({
  authorization: `Basic ${btoa(`x:${token}`)}`,
})

test('a private app asks for a credential, and judges the one it gets', async () => {
  let p = platform(SECRET)
  let { env } = p
  let { app } = await standing(env, 'private')
  await deploy(p, app, 1, { 'index.html': '<h1>hi</h1>\n' })
  let hers = await tokenFor(env, ADA)
  let his = await tokenFor(env, BEN)
  for (let path of ['/recipes.git/info/refs', '/recipes.git/git-upload-pack']) {
    let v2 = { 'git-protocol': 'version=2' }
    // Nothing offered: the challenge, which is the only way git learns to
    // send anything at all.
    let none = await asked(env, path, v2)
    assertEquals(none!.status, 401, path)
    assertEquals(
      none!.headers.get('www-authenticate'),
      'Basic realm="yaks.app"',
      path,
    )
    // Offered and worthless — a token under nobody's secret — is the same
    // answer, because nobody has proved anything yet.
    let junk = await asked(env, path, { ...v2, ...basic('yaks_nonsense') })
    assertEquals(junk!.status, 401, path)
    // Ben proved who he is and holds no seat in Ada's space: told for good.
    let ben = await asked(env, path, { ...v2, ...basic(his) })
    assertEquals(ben!.status, 403, path)
    assertEquals(await ben!.text(), 'git: not your repository\n')
  }
  // And Ada's own grant reaches her own app: the advertisement itself, at the
  // address a clone asks for it at.
  let ada = await asked(env, '/recipes.git/info/refs?service=git-upload-pack', {
    'git-protocol': 'version=2',
    ...basic(hers),
  })
  assertEquals(ada!.status, 200)
  assertEquals(
    ada!.headers.get('content-type'),
    'application/x-git-upload-pack-advertisement',
  )
})

for (let access of ['public', 'open', 'private']) {
  let p = platform(SECRET)
  let { env } = p
  let { dir, space, app } = await standing(env, access)
  let hers = await tokenFor(env, ADA)
  let his = await tokenFor(env, BEN)
  await deploy(p, app, 1, {
    'index.html': '<h1>hi</h1>\n',
    'seed/people.yml': '- name: a private fixture\n',
  })
  await deploy(p, app, 2, { 'index.html': '<h1>hi</h1>\n' })
  let head = (await refAt(held(meta(env)), app.eid))!
  let body = concat([
    pkt('command=fetch\n'),
    mark(DELIM),
    pkt(`want ${head}\n`),
    pkt('done\n'),
    mark(FLUSH),
  ])
  let fetch = (headers: HeadersInit) => {
    let req = new Request('https://ada.yaks.app/recipes.git/git-upload-pack', {
      method: 'POST',
      headers: { 'git-protocol': 'version=2', ...headers },
      body,
    })
    return answer({ env, req, path: new URL(req.url).pathname, space: 'ada' })
  }

  test(`${access} repositories require a writer seat for advertisement and history`, async () => {
    for (let [headers, status] of [[{}, 401], [basic(his), 403]] as const) {
      let refs = await asked(
        env,
        '/recipes.git/info/refs?service=git-upload-pack',
        {
          'git-protocol': 'version=2',
          ...headers,
        },
      )
      assertEquals(refs!.status, status)
      assertEquals((await fetch(headers))!.status, status)
    }
    for (let role of ['viewer', 'editor'] as const) {
      await dir.apply({
        entities: [{
          entity: { eid: '$ben' },
          member: { space: space.eid, person: BEN, role },
        }],
      }, by)
      let res = await fetch(basic(his))
      assertEquals(res!.status, role == 'viewer' ? 403 : 200)
      await res!.arrayBuffer()
      let seat = (await dir.member(space, BEN))!
      await dir.apply({
        entities: [{ entity: { eid: seat.eid }, member: null }],
      }, by)
    }
    let res = await fetch(basic(hers))
    assertEquals(res!.status, 200)
    let pack = new Uint8Array(await res!.arrayBuffer())
    assertEquals(new TextDecoder().decode(pack).includes('\x01PACK'), true)
  })
}

test('a trashed app is gone to a credential as much as to nobody', async () => {
  let p = platform(SECRET)
  let { env } = p
  let { app } = await standing(env, 'private', true)
  await deploy(p, app, 1, { 'index.html': '<h1>hi</h1>\n' })
  let hers = await tokenFor(env, ADA)
  let cases: [string, HeadersInit][] = [
    ['/recipes.git/info/refs', {}],
    ['/recipes.git/info/refs', basic(hers)],
    ['/nothing.git/info/refs', basic(hers)],
  ]
  for (let [path, head] of cases) {
    let res = await asked(env, path, { 'git-protocol': 'version=2', ...head })
    assertEquals(res!.status, 404)
    // Not a challenge: there is nothing here to sign in to.
    assertEquals(res!.headers.get('www-authenticate'), null)
    assertEquals(await res!.text(), 'git: no such repository\n')
  }
})

let askedGit = (env: Env, token: string, body: Uint8Array<ArrayBuffer>) => {
  let req = new Request('https://ada.yaks.app/.git/git-upload-pack', {
    method: 'POST',
    headers: { 'git-protocol': 'version=2', ...basic(token) },
    body,
  })
  return answer({ env, req, path: new URL(req.url).pathname, space: 'ada' })
}

let loadPack = async (env: Env, token: string, want: string, have?: string) => {
  let res = (await askedGit(
    env,
    token,
    concat([
      pkt('command=fetch\n'),
      mark(DELIM),
      pkt(`want ${want}\n`),
      have ? pkt(`have ${have}\n`) : pkt('done\n'),
      mark(FLUSH),
    ]),
  ))!
  assertEquals(res.status, 200)
  let bytes = new Uint8Array(await res.arrayBuffer())
  let text = new TextDecoder()
  let prefix = (have ? '0014acknowledgments\n000aready\n0001' : '') +
    '000dpackfile\n'
  assertEquals(text.decode(bytes.subarray(0, prefix.length)), prefix)
  let parts: Uint8Array[] = []
  for (let i = prefix.length; i < bytes.length;) {
    let size = Number.parseInt(text.decode(bytes.subarray(i, i + 4)), 16)
    if (!size) break
    assertEquals(bytes[i + 4], 1)
    parts.push(bytes.subarray(i + 5, i + size))
    i += size
  }
  return unpack(concat(parts), () => Promise.resolve(undefined))
}

let packKey = (space: Space) => `${space.store}/.git/pack/head`

let packHead = async (env: Env, space: Space) => {
  let object = await env.BLOBS.get(packKey(space))
  return object &&
    JSON.parse(new TextDecoder().decode(await object.arrayBuffer())).tip
}

let pushPage = async (
  env: Env,
  token: string,
  before: string,
  page: string,
  slug = 'notes',
) => {
  let clone = await loadPack(env, token, before)
  let root = treeEntries(
    clone.get(commitParts(clone.get(before)!.bytes).tree)!.bytes,
  )
  let apps = treeEntries(
    clone.get(root.find(({ name }) => name == 'apps')!.oid)!.bytes,
  )
  let objects: Obj[] = []
  let add = async (type: Obj['type'], bytes: Uint8Array) => {
    objects.push({ type, bytes })
    return await oid(type, bytes)
  }
  let file = await add('blob', utf8.encode(page))
  let notes = await add(
    'tree',
    treeBody([{ name: 'index.html', mode: FILE, oid: file }]),
  )
  let folder = await add(
    'tree',
    treeBody(
      [...apps.filter(({ name }) => name != slug), {
        name: slug,
        mode: DIR,
        oid: notes,
      }],
    ),
  )
  let tree = await add(
    'tree',
    treeBody([{ name: 'apps', oid: folder, mode: DIR }]),
  )
  let author = { name: 'Ada', email: 'ada@example.test', at: 0 }
  let after = await add(
    'commit',
    commitBody({
      tree,
      author,
      committer: author,
      parents: [before],
      message: `Edit ${slug}\n`,
    }),
  )
  let chunks: Uint8Array[] = [
    pkt(`${before} ${after} ${MAIN}\0report-status\n`),
    mark(FLUSH),
  ]
  for await (let chunk of pack(objects.length, objects)) chunks.push(chunk)
  let path = '/.git/git-receive-pack'
  let req = new Request(`https://ada.yaks.app${path}`, {
    method: 'POST',
    headers: {
      ...basic(token),
      'content-type': 'application/x-git-receive-pack-request',
    },
    body: concat(chunks),
  })
  let response = (await answer({ env, req, path, space: 'ada' }))!
  assertEquals(response.status, 200)
  assertStringIncludes(await response.text(), `ok ${MAIN}`)
  return after
}

// A platform whose directory leaves its Git work to yak-git, each reached only
// as its binding reaches it. The directory doing any itself fails the test.
let withGitWorker = () => {
  let bell = { cut: 0, rings: [] as unknown[], own: 0 }
  let p = platform(SECRET, {
    GIT_RINGS: {
      fetch: async (request: Request) => {
        bell.rings.push(await request.clone().json())
        if (bell.cut-- > 0) throw new Error('ring dropped')
        let { STORE, BLOBS, APEX, ERRORS } = p.env
        let work: Promise<unknown>[] = []
        let answer = await gitWorker.fetch(
          request,
          { STORE, BLOBS, APEX, ERRORS } as Parameters<
            typeof gitWorker.fetch
          >[1],
          { waitUntil: (going) => void work.push(going) },
        )
        await Promise.all(work)
        return answer
      },
    },
    GIT_PACKS: { refresh: () => Promise.resolve(void bell.own++) },
  })
  return { p, bell }
}

for (let cut of [0, 1]) {
  test(`yak-git packs a pushed space${cut ? ' whose ring was dropped' : ''}, and the directory does not`, async () => {
    let { p, bell } = withGitWorker()
    let { env } = p
    let { dir, space, app } = await standing(env, 'private')
    let tip = () => refAt(held(meta(env), true), space.eid)
    await deploy(p, app, 1, { 'index.html': 'first' }, true)
    let released = (await dir.app(space, app.slug))!
    await keepDeclaration(env, space, released, releaseOf(released), {
      vocab: {},
      tools: {},
    })
    await p.settled()
    bell.cut = cut
    let head = await pushPage(
      env,
      await tokenFor(env, ADA),
      (await tip())!,
      'Pushed',
      app.slug,
    )
    await until(async () => await packHead(env, space) == head, {
      label: 'the pack built',
    })
    await p.settled()
    assertEquals(bell.own, 0)
    assertEquals(bell.rings[0], { kind: 'directory', name: 'yak/platform' })
    assertEquals(await meta(env).query(unfinished), [])
  })
}
let unfinished = line`.effect.handler=git_pack,git_mint,git_prune`

test('a deployment owes yak-git its start-up work', async () => {
  let { p, bell } = withGitWorker()
  let { env } = p
  let { space, app } = await standing(env, 'private')
  await deploy(p, app, 1, { 'index.html': 'first' }, true)
  await p.settled()
  let ref = refEid(space.eid, MAIN)
  let marks = () => meta(env).query(pruned(ref))
  await meta(env).apply(
    [{ entity: { eid: ref }, history_pruned: null }],
    KERNEL,
  )
  assertEquals((await marks()).length, 0)
  await deployDirectory(p.object(PLATFORM_OBJECT))
  await until(async () => (await marks()).length, { label: 'the prune' })
  assertEquals(bell.own, 0)
})
let pruned = (ref: string) => line`.entity.eid=${ref}&.history_pruned`

test('a space push writes only its new objects and clones and fetches see them', async () => {
  let refreshes: string[] = []
  let refreshing = false
  let p = platform(SECRET, {
    GIT_PACKS: {
      refresh: async (space, tip) => {
        refreshes.push(tip)
        let { BLOBS, STORE, CLOCK } = p.env
        refreshing = true
        try {
          await refreshSpacePack(
            gitLoan({ BLOBS, STORE: childrenOf(STORE) })!,
            held(meta({ STORE, CLOCK }), true),
            space,
            tip,
          )
        } finally {
          refreshing = false
        }
      },
    },
  })
  let { env } = p
  let { dir, space, app } = await standing(env, 'private')
  let token = await tokenFor(env, ADA)
  let tip = async () => {
    let commit = await refAt(held(meta(env)), space.eid)
    assert(commit)
    return commit
  }
  let firstPacks = 0
  let save = env.BLOBS.put.bind(env.BLOBS)
  env.BLOBS.put = (key, body) => {
    if (key == packKey(space)) firstPacks++
    return save(key, body)
  }
  await deploy(p, app, 1, { 'index.html': '<h1>first</h1>' }, true)
  env.BLOBS.put = save
  assertEquals(firstPacks, 1)
  let released = (await dir.app(space, app.slug))!
  await keepDeclaration(env, space, released, releaseOf(released), {
    vocab: {},
    tools: {},
  })
  let before = await tip()
  assertEquals(await packHead(env, space), before)
  let initial = await loadPack(env, token, before)

  let get = env.BLOBS.get.bind(env.BLOBS)
  let put = env.BLOBS.put.bind(env.BLOBS)
  let packReads: string[] = []
  let packWrites: string[] = []
  let objectReads: string[] = []
  env.BLOBS.get = (key, options) => {
    if (refreshing && key.endsWith('/pack')) packReads.push(key)
    if (key.startsWith('git/') || key.startsWith('sha/')) objectReads.push(key)
    return get(key, options)
  }
  env.BLOBS.put = (key, body) => {
    if (key.endsWith('/pack')) packWrites.push(key)
    return put(key, body)
  }
  let page = '<h1>second</h1>'
  let sha = await digest(page)
  let after = await pushPage(env, token, before, page, 'recipes')
  assertEquals(objectReads.filter((key) => key.endsWith(sha)), [])
  // The push reused its own bytes, but a new request still has them pinned.
  let pin = await get('sha/' + sha)
  assert(pin)
  assertEquals(new TextDecoder().decode(await pin.arrayBuffer()), page)
  await p.settled()
  assertEquals(await tip(), after)
  assertEquals(await packHead(env, space), after)
  assertEquals(refreshes, [before, after])
  assertEquals(packReads, [])
  assertEquals(packWrites.length, 1)
  objectReads.length = 0
  let full = await loadPack(env, token, after)
  assertEquals(objectReads, [])
  let extra = await loadPack(env, token, after, before)
  assertEquals(extra.has(after), true)
  let segment = (await get(packWrites[0]))!
  let added = await unpack(
    new Uint8Array(await segment.arrayBuffer()),
    () => Promise.resolve(undefined),
  )
  assertEquals([...added.keys()].sort(), [...extra.keys()].sort())
  assertEquals(
    [...extra.keys()].sort(),
    [...full.keys()].filter((oid) => !initial.has(oid)).sort(),
  )
  assertEquals(
    [...full.keys()].sort(),
    [...initial.keys(), ...extra.keys()].sort(),
  )
})

test('a fresh space clone after app erasure contains only the surviving apps’ blobs', async () => {
  let p = platform(SECRET)
  let { env } = p
  let { dir, space, app } = await standing(env, 'private')
  let add = async (slug: string) => {
    await dir.apply({
      entities: [{
        entity: { eid: '$app' },
        app: { slug, space: space.eid, version: 0, access: 'private' },
      }],
    }, by)
    return (await dir.app(space, slug))!
  }
  let tip = () => refAt(held(meta(env), true), space.eid)
  let notes = await add('notes')
  let shared = 'A file both apps released independently.'
  let kept = ['Notes stay here.', shared, 'A new app at the old slug.']
  let gone = ['First fixture.', 'Second fixture.', 'Archived fixture.']
  await deploy(
    p,
    notes,
    1,
    { 'index.html': kept[0], 'shared.txt': kept[1] },
    true,
  )
  let stable = (await tip())!
  await deploy(p, app, 1, { 'old.txt': gone[0], 'shared.txt': shared }, true)
  await dir.apply({
    entities: [{
      entity: { eid: app.eid },
      app: { slug: 'cookbook' },
      former: { slug: 'recipes' },
    }],
  }, by)
  app = (await dir.app(space, 'cookbook'))!
  await deploy(p, app, 2, { 'private.txt': gone[1] }, true)
  await trash(env, dir, space, app, WHO)
  let bytes = utf8.encode(gone[2])
  let sha = await digest(bytes)
  await pins(r2Objects(env.BLOBS)).put(sha, bytes)
  await meta(env).apply([{
    entity: { eid: '$release' },
    deploy: {
      app: app.eid,
      version: 3,
      files: JSON.stringify({ 'archive.txt': sha }),
    },
  }], KERNEL)
  await importReleases(
    gitLoan(lentStore(env))!,
    held(meta(env), true),
    app.eid,
  )
  let replacement = await add('recipes')
  await deploy(p, replacement, 1, { 'index.html': kept[2] }, true)
  let oldTip = await tip()
  assertEquals(await packHead(env, space), oldTip)

  let archive = async () =>
    (await env.BLOBS.list({
      prefix: `${space.store}/.git/pack/archive/`,
    })).objects.map(({ key }) => key)
  let oldArchive = await archive()
  assert(oldArchive.length)
  let replacementTip = await refAt(held(meta(env)), replacement.eid)
  await erased(env, dir, space, (await dir.binned(space, app.eid))!, WHO)
  let keptKeys = new Set(await archive())
  assertEquals(oldArchive.filter((key) => keptKeys.has(key)), [])
  assertEquals(await dir.binned(space, app.eid), null)
  assertEquals(await refAt(held(meta(env)), app.eid), null)
  assertEquals(await refAt(held(meta(env)), replacement.eid), replacementTip)

  await dir.apply({
    entities: [{
      entity: { eid: '$seat' },
      member: { space: space.eid, person: BEN, role: 'editor' },
    }],
  }, by)
  let token = await tokenFor(env, BEN)
  let advertised = (await askedGit(
    env,
    token,
    concat([
      pkt('command=ls-refs\n'),
      mark(DELIM),
      pkt('symrefs\n'),
      mark(FLUSH),
    ]),
  ))!
  assertEquals(advertised.status, 200)
  let head = (await advertised.text()).match(/([a-f0-9]{40}) refs\/heads\/main/)
    ?.[1]
  assert(head && head != oldTip)
  assertEquals(await packHead(env, space), head)
  let clone = await loadPack(env, token, head)
  assert(clone.has(stable))
  assertEquals(clone.has(oldTip!), false)
  let blobs = [...clone].filter(([, object]) => object.type == 'blob').map((
    [id],
  ) => id)
  assertEquals(
    blobs.sort(),
    (await Promise.all(kept.map((body) => oid('blob', utf8.encode(body)))))
      .sort(),
  )
})

// Two apps released in one space, and everything kept for them that names a
// file or says a release's message.
let collecting = async () => {
  let p = platform(SECRET)
  let { env } = p
  let { dir, space, app } = await standing(env, 'private')
  await dir.apply({
    entities: [{
      entity: { eid: '$app' },
      app: { slug: 'notes', space: space.eid, version: 0, access: 'private' },
    }],
  }, by)
  let notes = (await dir.app(space, 'notes'))!
  await deploy(p, notes, 1, { 'kept.txt': 'One' }, true, 'Kept words one')
  await deploy(p, app, 1, { 'lost.txt': 'Two' }, true, 'Lost words one')
  await deploy(p, notes, 2, { 'kept.txt': 'Three' }, true, 'Kept words two')
  await deploy(p, app, 2, { 'lost.txt': 'Four' }, true, 'Lost words two')
  let dirNow = () => held(meta(env), true)
  let git = () => metaOf(storeOf(env.STORE, GIT))
  let start = Date.now()
  let pass = (days: number) =>
    collectGit(
      gitLoan(lentStore(env))!,
      dirNow(),
      start + days * 86_400_000 + 1000,
    )
  let says = async (words: string) => {
    let raw = r2RawObjects(env.BLOBS)
    let found: string[] = []
    let text = new TextDecoder()
    for (let key of await raw.list(BODY)) {
      if (text.decode((await raw.read(key))!).includes(words)) found.push(key)
    }
    let rows = await meta(env).query(line`.commit`)
    for (let row of rows) {
      if (JSON.stringify(row).includes(words)) found.push(row.entity.eid)
    }
    return found
  }
  // The stored objects, and the ones a standing root reaches.
  let kept = async () => {
    let from = objectReader(gitLoan(lentStore(env))!.store(), {
      get: bodies(r2Objects(env.BLOBS)).get,
    })
    let whole = await reached(from, await standingRoots(dirNow()))
    let rows = await git().query(line`.gitobj&.fields=gitobj.type`)
    return {
      stored: rows.map((row) => row.entity.eid).sort(),
      whole: [...whole.keys()].sort(),
    }
  }
  return { p, env, dir, space, app, notes, pass, says, kept, git }
}

test('an erased app leaves no Git object, file name or message of its own', async () => {
  let t = await collecting()
  let { env, dir, space, app } = t
  assert((await t.says('lost.txt')).length)
  assert((await t.says('Lost words')).length)
  await trash(env, dir, space, app, WHO)
  // In the trash it can still be restored, so nothing of it goes.
  assertEquals(await t.pass(0), null)
  await erased(env, dir, space, (await dir.binned(space, app.eid))!, WHO)
  assert((await t.pass(0))!.marked)
  await t.pass(1)
  assertEquals(await t.says('lost.txt'), [])
  assertEquals(await t.says('Lost words'), [])
  assert((await t.pass(2))!.removed)
  assertEquals(await t.pass(3), null)
  let { stored, whole } = await t.kept()
  assertEquals(stored, whole)
  assert((await t.says('Kept words one')).length)
  let tip = (await refAt(held(meta(env), true), space.eid))!
  let clone = await loadPack(env, await tokenFor(env, ADA), tip)
  for (let words of ['One', 'Three']) {
    assert(clone.has(await oid('blob', utf8.encode(words))))
  }
})

test('the directory’s own schedule starts the job that removes Git objects', async () => {
  let t = await collecting()
  let { p, env, dir, space, app } = t
  await trash(env, dir, space, app, WHO)
  await erased(env, dir, space, (await dir.binned(space, app.eid))!, WHO)
  await p.settled()
  assertEquals(await t.git().query(line`.unreached`), [])
  let [row] = await meta(env).query('.sweep.kind=git_collect&.wake')
  assert(row)
  await meta(env).apply([{
    entity: { eid: row.entity.eid },
    fired: { at: new Date().toISOString() },
  }])
  await p.settled()
  assert((await t.git().query(line`.unreached`)).length)
})

test('the daily job removes an erased app’s Git objects, and a pass that fails is made again', async () => {
  let t = await collecting()
  let { env, dir, space, app } = t
  await trash(env, dir, space, app, WHO)
  await erased(env, dir, space, (await dir.binned(space, app.eid))!, WHO)
  let start = Date.now()
  let sweep = (days: number) => {
    let at = start + days * 86_400_000 + 1000
    // Only the job runs at that time: no other object's alarm comes due.
    env.CLOCK = { now: () => at, after: () => () => {} }
    let app = gitRuns({ ...lentStore(env), CLOCK: env.CLOCK }, () => meta(env))
    let run = effects(null, { app }).git_collect
    return Promise.resolve(run(
      { entity: { eid: derivedEid('git object collection') } } as never,
      null as never,
      null as never,
    ))
  }
  await sweep(0)
  assert((await t.says('lost.txt')).length)
  let blobs = env.BLOBS
  env.BLOBS = new Proxy(blobs, {
    get: (to, name) => {
      let of = Reflect.get(to, name)
      if (typeof of != 'function') return of
      return name == 'delete'
        ? () => Promise.reject(new Error('the bucket is down'))
        : of.bind(to)
    },
  })
  await assertRejects(() => sweep(1), Error, 'the bucket is down')
  env.BLOBS = blobs
  assert((await t.says('lost.txt')).length)
  await sweep(1)
  assertEquals(await t.says('lost.txt'), [])
  await sweep(2)
  let { stored, whole } = await t.kept()
  assertEquals(stored, whole)
})

test('a commit a standing app let go of keeps its objects when another app that shares them is erased', async () => {
  let t = await collecting()
  let { env, dir, space, app, notes } = t
  let commit = (await refAt(held(meta(env), true), app.eid))!
  await meta(env).apply([{
    entity: { eid: '$let' },
    git_retirement: { commits: [commit], owner: notes.eid },
  }], KERNEL)
  await trash(env, dir, space, app, WHO)
  await erased(env, dir, space, (await dir.binned(space, app.eid))!, WHO)
  for (let day of [0, 1, 2]) await t.pass(day)
  let from = objectReader(gitLoan(lentStore(env))!.store(), {
    get: bodies(r2Objects(env.BLOBS)).get,
  })
  let whole = await reached(from, { commits: [commit], trees: [] })
  assert(whole.has(await oid('blob', utf8.encode('Four'))))
})

test('a rehearsal counts what erasing a space would remove and changes nothing', async () => {
  let t = await collecting()
  let { env, app, notes, space } = t
  let before = await t.kept()
  let { standing, going } = await rehearsed(
    gitLoan(lentStore(env))!,
    held(meta(env), true),
    { apps: [app.eid, notes.eid], spaces: [space.eid] },
  )
  assertEquals(standing, 0)
  assertEquals(
    Object.values(going).reduce((a, b) => a + b, 0),
    before.stored.length,
  )
  assertEquals(await t.kept(), before)
  assertEquals(await t.git().query(line`.unreached`), [])
})

test('an erased space leaves no Git object of its own', async () => {
  let t = await collecting()
  let { env, dir, space } = t
  await erase(env, dir, await doomed(dir, space), WHO)
  await erase(env, dir, await doomed(dir, (await dir.space('ada'))!), WHO)
  assertEquals(await dir.space('ada'), null)
  for (let day of [0, 1, 2]) await t.pass(day)
  assertEquals((await t.kept()).stored, [])
  assertEquals(await r2RawObjects(env.BLOBS).list(BODY), [])
})

test("a space's stored index says which files its history still reaches", async () => {
  await using p = platform(SECRET)
  let { env } = p
  let { dir, space, app } = await standing(env, 'public')
  await deploy(p, app, 1, { 'index.html': 'First words' }, true)
  await deploy(p, app, 2, { 'index.html': 'Second words' }, true)
  let shas = await Promise.all(
    ['First words', 'Second words', 'Never kept'].map((t) =>
      digest(utf8.encode(t))
    ),
  )
  let reached = async () =>
    [
      ...await heldInGit(
        gitLoan(lentStore(env))!,
        held(meta(env), true),
        await dir.all(),
        shas,
      ),
    ].sort()
  assertEquals(await reached(), shas.slice(0, 2).sort())
  await trash(env, dir, space, app, WHO)
  await erased(env, dir, space, (await dir.binned(space, app.eid))!, WHO)
  assertEquals(await reached(), [])
})

test('a history still holding an app erased before erasure rewrote it is pruned once', async () => {
  let p = platform(SECRET)
  let { env } = p
  let { dir, space, app } = await standing(env, 'private')
  let add = async (slug: string) => {
    await dir.apply({
      entities: [{
        entity: { eid: '$app' },
        app: { slug, space: space.eid, version: 0, access: 'private' },
      }],
    }, by)
    return (await dir.app(space, slug))!
  }
  let tip = () => refAt(held(meta(env), true), space.eid)
  let kept = ['Notes stay here.', 'Trashed, not erased.', 'The new recipes.']
  let gone = ['First erased.', 'Second erased.']
  let notes = await add('notes')
  await deploy(p, notes, 1, { 'index.html': kept[0] }, true)
  let binned = await add('drafts')
  await deploy(p, binned, 1, { 'index.html': kept[1] }, true)
  await deploy(p, app, 1, { 'index.html': gone[0] }, true)
  await deploy(p, app, 2, { 'index.html': gone[1] }, true)
  await trash(env, dir, space, binned, WHO)
  // A trashed app that has never released only has its former slug.
  await trash(env, dir, space, await add('unpublished'), WHO)
  // Erased as it was before its erasure rewrote the space's history: the row
  // and its releases gone, its paths left behind.
  await dir.apply(
    { entities: [{ entity: { eid: app.eid }, tombstone: {} }] },
    by,
  )
  let replacement = await add('recipes')
  await deploy(p, replacement, 1, { 'index.html': kept[2] }, true)
  await p.settled()

  await dir.apply({
    entities: [{
      entity: { eid: '$seat' },
      member: { space: space.eid, person: BEN, role: 'editor' },
    }],
  }, by)
  let token = await tokenFor(env, BEN)
  let blobs = async () => {
    let head = (await tip())!
    assertEquals(await packHead(env, space), head)
    let clone = await loadPack(env, token, head)
    return [...clone].filter(([, object]) => object.type == 'blob')
      .map(([id]) => id).sort()
  }
  let ids = (bodies: string[]) =>
    Promise.all(bodies.map((body) => oid('blob', utf8.encode(body))))
  let unwalked = async () =>
    (await meta(env).query(unpruned)).map((r) => r.entity.eid)
  assertEquals(await blobs(), (await ids([...kept, ...gone])).sort())
  // A ref is walked once, when it is made. One made before is owed the walk.
  let ref = refEid(space.eid, MAIN)
  assertEquals(await unwalked(), [])
  await meta(env).apply(
    [{ entity: { eid: ref }, history_pruned: null }],
    KERNEL,
  )
  assertEquals(await unwalked(), [ref])

  let oldTip = await tip()
  let put = env.BLOBS.put
  let failure = new Error('could not write the clone pack')
  env.BLOBS.put = (...args) =>
    args[0] == packKey(space)
      ? Promise.reject(failure)
      : put.apply(env.BLOBS, args)
  try {
    await assertRejects(
      () => pruneGit(gitLoan(lentStore(env))!, held(meta(env), true), space),
      Error,
      failure.message,
    )
    assertEquals(await unwalked(), [ref])
    let cleanTip = (await tip())!
    assert(cleanTip != oldTip)
    let clone = await loadPack(env, token, cleanTip)
    for (let id of await ids(kept)) assert(clone.has(id))
    for (let id of await ids(gone)) assert(!clone.has(id))
  } finally {
    env.BLOBS.put = put
  }

  // A deploy leaves an exhausted run parked. Retrying that run completes
  // the pack from the rewritten ref and marks the space clean.
  let run = effectInvocation('git_prune', ref)
  run.effect = { ...run.effect as Comp, state: 'failed', attempts: 3 }
  await meta(env).apply([run], KERNEL)
  assertEquals(await unwalked(), [])
  let store = storeOf(env.STORE, DIRECTORY)
  assertEquals(await retryEffects(store, 'git_prune'), 1)
  await p.settled()
  let marks = () => meta(env).query(line`.entity.eid=${ref}&.history_pruned`)
  assertEquals((await marks()).length, 1)
  assertEquals(await blobs(), (await ids(kept)).sort())
  let pruned = await tip()
  assertEquals(
    await pruneGit(gitLoan(lentStore(env))!, held(meta(env), true), space),
    {
      paths: 0,
      snapshots: 0,
    },
  )
  assertEquals(await tip(), pruned)

  await dir.apply({
    entities: [{ entity: { eid: space.eid }, tombstone: {} }],
  }, by)
  assertEquals(await tip(), null)
  assertEquals((await marks()).length, 0)
  assertEquals(
    await pruneGit(gitLoan(lentStore(env))!, held(meta(env), true), space),
    {
      paths: 0,
      snapshots: 0,
    },
  )
})

// A space whose history holds a retired app, with a notes app pushed beside
// it, and a writer that pushes notes again after each of the first `times`
// writes `at` picks while the prune or erasure runs. The app is removed as
// erasure did before it rewrote history, or trashed to be erased.
let busy = async (
  at: (key: string) => boolean,
  times: number,
  { trashed = false, ...vars }: Partial<Env> & { trashed?: boolean } = {},
) => {
  let p = platform(SECRET, vars)
  let { env } = p
  let { dir, space, app } = await standing(env, 'private')
  await dir.apply({
    entities: [{
      entity: { eid: '$notes' },
      app: {
        slug: 'notes',
        space: space.eid,
        version: 0,
        access: 'private',
        store: 'ada/notes.aaa222',
      },
    }],
  }, by)
  let gone = 'Erased recipe'
  let token = await tokenFor(env, ADA)
  let m = meta(env)
  let tip = () => refAt(held(m, true), space.eid)
  await deploy(p, app, 1, { 'index.html': gone }, true)
  if (trashed) await trash(env, dir, space, app, WHO)
  else {
    await dir.apply(
      { entities: [{ entity: { eid: app.eid }, tombstone: {} }] },
      by,
    )
  }
  await pushPage(env, token, (await tip())!, 'First notes')
  await p.settled()
  let old = (await tip())!
  let pushed: string[] = []
  let pushing = false
  let put = env.BLOBS.put
  env.BLOBS.put = async (...args) => {
    let saved = await put.apply(env.BLOBS, args)
    if (at(args[0]) && !pushing && pushed.length < times) {
      // The writer's own push writes too, and pushes nothing more.
      pushing = true
      let page = `Pushed ${pushed.length}`
      pushed.push(await pushPage(env, token, (await tip())!, page))
      pushing = false
    }
    return saved
  }
  let ref = refEid(space.eid, MAIN)
  return {
    p,
    env,
    dir,
    space,
    app,
    token,
    tip,
    ref,
    old,
    pushed,
    erased: await oid('blob', utf8.encode(gone)),
    stop: () => env.BLOBS.put = put,
    marks: () => m.query(line`.entity.eid=${ref}&.history_pruned`),
    runs: () => m.query(line`.effect.handler=git_prune&.effect.target=${ref}`),
    rewrites: (origin: string) =>
      m.query(line`.commit.target=${space.eid}&.commit.origin=${origin}`),
    // Owe the ref a prune, as a deploy finds one made before erasure
    // rewrote history, and run it once.
    prune: async () => {
      let run = effectInvocation('git_prune', ref)
      run.effect = { ...run.effect as Comp, state: 'failed', attempts: 3 }
      await m.apply(
        [{ entity: { eid: ref }, history_pruned: null }, run],
        KERNEL,
      )
      let store = storeOf(env.STORE, DIRECTORY)
      assertEquals(await retryEffects(store, run.entity.eid), 1)
      await p.settled()
    },
  }
}

let rewriting = (key: string) => key.startsWith(BODY)

for (let phase of ['rewrite', 'pack'] as const) {
  test(`a push during prune's ${phase} survives and the prune finishes onto it`, async () => {
    let s = await busy(
      (key) => phase == 'rewrite' ? rewriting(key) : key == packKey(s.space),
      1,
    )
    try {
      await s.prune()
    } finally {
      s.stop()
    }
    let [pushed] = s.pushed
    assert(pushed)
    let head = (await s.tip())!
    assertEquals((await s.marks()).length, 1)
    assertEquals(await s.runs(), [])
    assertEquals(await packHead(s.env, s.space), head)
    if (phase == 'rewrite') {
      assertEquals((await s.rewrites(pushed)).map((row) => row.entity.eid), [
        head,
      ])
    } else assertEquals(head, pushed)
    let clone = await loadPack(s.env, s.token, head)
    assertEquals(clone.has(s.erased), false)
    assert(clone.has(await oid('blob', utf8.encode('Pushed 0'))))
    assertEquals(commitParts(clone.get(head)!.bytes).message, 'Edit notes\n')
  })
}

// Before 8c6224e39 a push that moved main through every try left the run
// failed, and no deployment owed the ref a prune again (T-5087).
test('a deployment puts a failed prune of an unpruned ref back, and it finishes', async () => {
  let s = await busy(() => false, 0)
  let run = effectInvocation('git_prune', s.ref)
  run.effect = { ...run.effect as Comp, state: 'failed', attempts: 3 }
  let m = meta(s.env)
  await m.apply([{ entity: { eid: s.ref }, history_pruned: null }, run], KERNEL)
  await deployDirectory(s.p.object(PLATFORM_OBJECT))
  await s.p.settled()
  assertEquals((await s.marks()).length, 1)
  assertEquals(await s.runs(), [])
  let clone = await loadPack(s.env, s.token, (await s.tip())!)
  assertEquals(clone.has(s.erased), false)
})

test('a prune that main keeps moving under finishes in its run', async () => {
  let s = await busy(rewriting, 3)
  try {
    await s.prune()
  } finally {
    s.stop()
  }
  assertEquals(s.pushed.length, 3)
  let head = (await s.tip())!
  assertEquals((await s.marks()).length, 1)
  assertEquals(await s.runs(), [])
  assertEquals((await s.rewrites(s.pushed[2])).map((row) => row.entity.eid), [
    head,
  ])
  let clone = await loadPack(s.env, s.token, head)
  assertEquals(clone.has(s.erased), false)
  for (let n of [0, 1, 2]) {
    assert(clone.has(await oid('blob', utf8.encode(`Pushed ${n}`))))
  }
})

test('pushes during an erasure survive it, and the erasure finishes onto them', async () => {
  let s = await busy(rewriting, 2, { trashed: true })
  try {
    await erased(
      s.env,
      s.dir,
      s.space,
      (await s.dir.binned(s.space, s.app.eid))!,
      WHO,
    )
  } finally {
    s.stop()
  }
  assertEquals(s.pushed.length, 2)
  assertEquals(await s.dir.binned(s.space, s.app.eid), null)
  let head = (await s.tip())!
  assertEquals((await s.rewrites(s.pushed[1])).map((row) => row.entity.eid), [
    head,
  ])
  let clone = await loadPack(s.env, s.token, head)
  assertEquals(clone.has(s.erased), false)
  for (let n of [0, 1]) {
    assert(clone.has(await oid('blob', utf8.encode(`Pushed ${n}`))))
  }
})

test("a push's release is live before its objects are stored, and the push answers once they are", async () => {
  let s = await busy(() => false, 0)
  let version = async () => (await s.dir.app(s.space, 'notes'))!.version
  let was = await version()
  let before = (await s.tip())!
  let stored = Promise.withResolvers<void>()
  let holding = s.env.BLOBS.put
  s.env.BLOBS.put = async (...args) => {
    if (args[0].startsWith(BODY)) await stored.promise
    return await holding.apply(s.env.BLOBS, args)
  }
  let answered = false
  let pushed = pushPage(s.env, s.token, before, 'Live first')
    .finally(() => answered = true)
  try {
    await until(async () => await version() == was! + 1)
    assertEquals([answered, await s.tip()], [false, before])
  } finally {
    s.env.BLOBS.put = holding
    stored.resolve()
  }
  let after = await pushed
  assertEquals(await s.tip(), after)
})
