import {
  commitBody,
  commitParts,
  concat,
  DELIM,
  DIR,
  DRAFT,
  FILE,
  FLUSH,
  MAIN,
  mark,
  type Obj,
  oid,
  pack,
  pkt,
  treeBody,
  treeEntries,
} from '@yaks/git'
import { unpack } from '../../packages/git/unpack.ts'
import { line } from '@yaks/query'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { test, until } from '@yaks/testing'
import {
  client,
  connector,
  kernel,
  meta,
  seed,
  txt,
  unique,
  vocabFile,
} from './probe.ts'
import { letters } from '../../packages/cloudflare-mail/testing.ts'
import type { Comp } from '@yaks/graph'

let k = await kernel()
let space = unique('git-push')
let merged = unique('git-merge')
let erasing = unique('git-erase')
let seeded = unique('git-seed')
let repeated = unique('git-again')
let { cookie, eids, email } = await seed(k, [
  { slug: space, apps: ['east', 'west'] },
  { slug: merged, apps: ['north'] },
  { slug: erasing, apps: ['kept', 'gone'] },
  { slug: seeded, apps: ['shelf'] },
  { slug: repeated, apps: ['page'] },
])
let agent = connector(k, cookie)
let at = (app: string) => ({ space, app })
let host = `${space}.yaks.app`
let utf8 = new TextEncoder()
let author = { name: 'Editor', email: 'editor@example.test', at: 0 }
let ZERO = '0'.repeat(40)
let message = 'Update both apps\n\nKeep the release note whole.\n'

let tip = async (app: string | null, branch = MAIN, at = space) => {
  let target = eids[app ? `${at}/${app}` : at]
  let [row] = await meta(k).query(line`.ref.app=${target}&.ref.name=${branch}`)
  return (row?.ref as Comp | undefined)?.commit as string | undefined
}
let send = async (
  app: string | null,
  branch: string,
  before: string | undefined,
  after: string,
  objects: Obj[],
  authenticated = true,
  to = host,
) => {
  let packet = concat([
    pkt(`${before ?? ZERO} ${after} ${branch}\0report-status\n`),
    mark(0),
    new Uint8Array(
      await new Response(pack(objects.length, objects)).arrayBuffer(),
    ),
  ])
  let url = `/${app ?? ''}.git/git-receive-pack`
  let response = await k.at(to, url, {
    method: 'POST',
    body: packet,
    headers: {
      'content-type': 'application/x-git-receive-pack-request',
      ...authenticated ? { cookie } : {},
    },
  })
  return {
    status: response.status,
    text: await response.text(),
    timing: response.headers.get('server-timing') ?? '',
  }
}

let make = () => {
  let objects: Obj[] = []
  let add = async (type: Obj['type'], bytes: Uint8Array) => {
    objects.push({ type, bytes })
    return await oid(type, bytes)
  }
  let dir = (names: Record<string, string>, mode = DIR) =>
    add(
      'tree',
      treeBody(
        Object.entries(names).map(([name, oid]) => ({ name, oid, mode })),
      ),
    )
  return {
    objects,
    app: async (page: string, more: Record<string, string> = {}) =>
      dir(
        Object.fromEntries(
          await Promise.all(
            Object.entries({ 'index.html': page, ...more }).map(
              async ([name, text]) => [
                name,
                await add('blob', utf8.encode(text)),
              ],
            ),
          ),
        ),
        FILE,
      ),
    root: async (apps: Record<string, string>) =>
      dir({ apps: await dir(apps) }),
    commit: (
      tree: string,
      previous: string | string[] | undefined,
      note = message,
    ) =>
      add(
        'commit',
        commitBody({
          tree,
          author,
          committer: author,
          parents: [previous ?? []].flat(),
          message: note,
        }),
      ),
  }
}

for (let app of ['east', 'west']) {
  await agent.tool('app_files', {
    ...at(app),
    path: 'index.html',
    content: `<h1>${app} one</h1>`,
  })
  await agent.tool('app_deploy', { ...at(app), message: 'Initial release' })
}

let oldSpace = await tip(null)
let oldEast = await tip('east')
let edit = make()
let editTip = await edit.commit(await edit.app('<h1>east draft</h1>'), oldEast)
let anonymous = await send(
  'east',
  DRAFT,
  undefined,
  editTip,
  edit.objects,
  false,
)
let protectedMain = await send('east', MAIN, oldEast, editTip, edit.objects)
let appPush = await send('east', DRAFT, undefined, editTip, edit.objects)
let draftRef = await tip('east', DRAFT)
let unchanged = await tip('east')
let fork = make()
let forkTip = await fork.commit(await fork.app('<h1>out of date</h1>'), oldEast)
let noForce = await send('east', DRAFT, editTip, forkTip, fork.objects)
await agent.tool('app_deploy', {
  ...at('east'),
  draft: (await meta(k).query(line`.app_draft.app=${eids[`${space}/east`]}`))[0]
    ?.entity.eid,
  message,
})
let releasedEast = await tip('east')
let sourceSpace = await tip(null)
let batch = make()
let west = await batch.app('<h1>west two</h1>')
let first = await batch.commit(
  await batch.root({ east: await batch.app('<h1>east two</h1>'), west }),
  sourceSpace,
)
let batchTip = await batch.commit(
  await batch.root({ east: await batch.app('<h1>east three</h1>'), west }),
  first,
  'Follow up in the east app.\n\nKeep this note too.',
)
let spacePush = await send(null, MAIN, sourceSpace, batchTip, batch.objects)
let releasedSpace = await tip(null)
let released = (await Promise.all(
  ['east', 'west'].map((app) =>
    meta(k).query(
      line`.deploy.app=${
        eids[`${space}/${app}`]
      }&.order=-deploy.version&.limit=1`,
    )
  ),
)).flat()
let notes = await Promise.all(
  ['east', 'west'].map((app) => agent.tool('app_versions', at(app))),
)
let refused = make()
let invalid = await refused.commit(
  await refused.root({
    east: await refused.app('<h1>east remains unchanged</h1>'),
    west: await refused.app('<script src="/missing.js"></script>'),
  }),
  batchTip,
)
let failedPush = await send(null, MAIN, batchTip, invalid, refused.objects)
let afterFailure = await tip(null)
// A writer's first push to a space is a merge whose side branch began the
// app's folder; only the merge releases it, at another tree.
let branch = make()
let base = await branch.commit(await branch.root({}), undefined)
let begun = await branch.commit(
  await branch.root({ north: await branch.app('<h1>north begun</h1>') }),
  base,
)
let north = await branch.root({ north: await branch.app('<h1>north one</h1>') })
let finished = await branch.commit(north, begun)
let mergeTip = await branch.commit(north, [base, finished], 'Merge north\n')
let mergePush = await send(
  null,
  MAIN,
  undefined,
  mergeTip,
  branch.objects,
  true,
  `${merged}.yaks.app`,
)
await k.settled()
let afterMerge = await tip(null, MAIN, merged)

// A clone of a space's main branch: every object a fresh fetch receives.
let clone = async (at: string) => {
  let head = (await tip(null, MAIN, at))!
  let response = await k.at(`${at}.yaks.app`, '/.git/git-upload-pack', {
    method: 'POST',
    headers: {
      cookie,
      'git-protocol': 'version=2',
      'content-type': 'application/x-git-upload-pack-request',
    },
    body: concat([
      pkt('command=fetch\n'),
      mark(DELIM),
      pkt(`want ${head}\n`),
      pkt('done\n'),
      mark(FLUSH),
    ]),
  })
  let bytes = new Uint8Array(await response.arrayBuffer())
  let parts: Uint8Array[] = []
  let words = new TextDecoder()
  for (let i = '000dpackfile\n'.length; i < bytes.length;) {
    let size = parseInt(words.decode(bytes.subarray(i, i + 4)), 16)
    if (!size) break
    if (bytes[i + 4] == 1) parts.push(bytes.subarray(i + 5, i + size))
    i += size
  }
  return {
    head,
    objects: await unpack(concat(parts), () => Promise.resolve(undefined)),
  }
}
let appsAt = (objects: Map<string, Obj>, commit: string) => {
  let entries = (oid: string) => treeEntries(objects.get(oid)!.bytes)
  let root = entries(commitParts(objects.get(commit)!.bytes).tree)
  let apps = root.find((entry) => entry.name == 'apps')!
  return Object.fromEntries(entries(apps.oid).map((e) => [e.name, e.oid]))
}
let blob = (page: string) => oid('blob', utf8.encode(page))
let goneApp = { space: erasing, app: 'gone' }
for (let app of ['kept', 'gone']) {
  await agent.tool('app_files', {
    space: erasing,
    app,
    path: 'index.html',
    content: `<h1>${app} one</h1>`,
  })
  await agent.tool('app_deploy', { space: erasing, app, message: 'Release' })
}
await k.settled()
// The writer's clone, made before the erasure.
let writer = await clone(erasing)
let goneEid = eids[`${erasing}/gone`]
await agent.tool('app_delete', goneApp)
await agent.tool('app_erase', { space: erasing, app: goneEid })
let mail = await until(
  () => letters(k, email).findLast((l) => l.subject.includes('Erase')),
  { timeout: 20_000, poll: 100, label: 'the erase letter' },
)
let page = /https:\/\/yaks\.app(\/space\/[\w-]+\/confirm\/app\/[\w-]+)\?t=(\S+)/
  .exec(mail!.body)!
let pressed = await k.at('yaks.app', page[1], {
  method: 'POST',
  headers: {
    cookie,
    'content-type': 'application/x-www-form-urlencoded',
  },
  body: new URLSearchParams({ t: decodeURIComponent(page[2]) }).toString(),
})
let erasedPage = await pressed.text()
await k.settled()
let cleaned = await clone(erasing)
let cleanTree = commitParts(cleaned.objects.get(cleaned.head)!.bytes).tree
let theirs = [...writer.objects.values()]
// Pushing the old branch back on purpose: a merge with the new tip's tree.
let deliberate = make()
let deliberateTip = await deliberate.commit(
  cleanTree,
  [cleaned.head, writer.head],
  'Merge my old main\n',
)
let deliberatePush = await send(
  null,
  MAIN,
  cleaned.head,
  deliberateTip,
  [...theirs, ...deliberate.objects],
  true,
  `${erasing}.yaks.app`,
)
// The writer's own work since the clone, then `git pull` after the forced
// update, which merges the diverged branches and keeps the erased folder.
let local = make()
let edited = await local.app('<h1>kept edited</h1>')
let work = await local.commit(
  await local.root({ ...appsAt(writer.objects, writer.head), kept: edited }),
  writer.head,
  'Edit kept\n',
)
let pulled = await local.commit(
  await local.root({ ...appsAt(writer.objects, writer.head), kept: edited }),
  [work, cleaned.head],
  "Merge branch 'main'\n",
)
let pulledPush = await send(
  null,
  MAIN,
  cleaned.head,
  pulled,
  [...theirs, ...local.objects],
  true,
  `${erasing}.yaks.app`,
)
// The same pull with the erased folder removed before committing the merge.
let resolved = await local.commit(
  await local.root({ kept: edited }),
  [work, cleaned.head],
  "Merge branch 'main'\n",
)
let resolvedPush = await send(
  null,
  MAIN,
  cleaned.head,
  resolved,
  [...theirs, ...local.objects],
  true,
  `${erasing}.yaks.app`,
)
// The erased app's files rebuilt on a side branch, with no erased commit.
let rebuilt = make()
let carried = await rebuilt.commit(
  await rebuilt.root({
    ...appsAt(cleaned.objects, cleaned.head),
    gone: await rebuilt.app('<h1>gone one</h1>'),
  }),
  cleaned.head,
  'Bring it back\n',
)
let rebuiltPush = await send(
  null,
  MAIN,
  cleaned.head,
  await rebuilt.commit(cleanTree, [cleaned.head, carried], 'Merge\n'),
  rebuilt.objects,
  true,
  `${erasing}.yaks.app`,
)
let refusedAt = await tip(null, MAIN, erasing)
// What the refusal says to do: reset to origin/main and re-apply the work.
let again = make()
let reapplied = await again.commit(
  await again.root({ kept: await again.app('<h1>kept edited</h1>') }),
  cleaned.head,
  'Edit kept\n',
)
let reappliedPush = await send(
  null,
  MAIN,
  cleaned.head,
  reapplied,
  again.objects,
  true,
  `${erasing}.yaks.app`,
)
await k.settled()
// A writer seated after the erasure clones the space.
let later = await clone(erasing)
let keptPage = await (await k.at(`${erasing}.yaks.app`, '/kept/')).text()
let pages = await Promise.all(
  ['east', 'west'].map(async (app) => (await k.at(host, `/${app}/`)).text()),
)
// A push of two commits, the seed changed in the first: the release that goes
// live compares it with the one that was live, not with the commit before.
let book = crypto.randomUUID()
let shelved = (title: string) => ({
  'vocab.json': vocabFile({ shelf_book: { title: txt } }),
  'seed.json': JSON.stringify([
    { entity: { eid: book }, shelf_book: { title } },
  ]),
})
let shelf = { space: seeded, app: 'shelf' }
await agent.tool('app_files', {
  ...shelf,
  files: Object.entries({ 'index.html': '<h1>one</h1>', ...shelved('Old') })
    .map(([path, content]) => ({ path, content })),
})
await agent.tool('app_deploy', { ...shelf, message: 'Initial release' })
await k.settled()
let shelfWas = await tip(null, MAIN, seeded)
let two = make()
let moved = await two.commit(
  await two.root({
    shelf: await two.app('<h1>two</h1>', shelved('New')),
  }),
  shelfWas,
)
let after = await two.commit(
  await two.root({
    shelf: await two.app('<h1>three</h1>', shelved('New')),
  }),
  moved,
)
let shelfPush = await send(
  null,
  MAIN,
  shelfWas,
  after,
  two.objects,
  true,
  `${seeded}.yaks.app`,
)
await k.settled()
let shelfRows = await client(k, `${seeded}.yaks.app`, 'shelf', cookie)
  .get('.shelf_book')
// One commit pushed again after each way its draft closes.
let page1 = { space: repeated, app: 'page' }
let repeatHost = `${repeated}.yaks.app`
let advertised = async () => {
  let response = await k.at(
    repeatHost,
    '/page.git/info/refs?service=git-receive-pack',
    { headers: { cookie } },
  )
  return (await response.text()).includes(DRAFT)
}
let openCommits = async () =>
  (await meta(k).query(
    line`.app_draft.app=${eids[`${repeated}/page`]}`,
  )).map((r) => (r.app_draft as Comp).commit)
let served = async () => (await k.at(repeatHost, '/page/')).text()
await agent.tool('app_files', {
  ...page1,
  path: 'index.html',
  content: '<h1>page one</h1>',
})
await agent.tool('app_deploy', { ...page1, message: 'Initial release' })
let same = make()
let sameTip = await same.commit(
  await same.app('<h1>page two</h1>'),
  await tip('page', MAIN, repeated),
)
let pushSame = (objects: Obj[]) =>
  send('page', DRAFT, undefined, sameTip, objects, true, repeatHost)
let releaseSame = async () =>
  await agent.tool('app_deploy', {
    ...page1,
    draft: (await meta(k).query(
      line`.app_draft.app=${eids[`${repeated}/page`]}`,
    ))[0]?.entity.eid,
    message,
  })
let firstPush = await pushSame(same.objects)
let whileOpen = await advertised()
await agent.tool('app_files', { ...page1, op: 'discard' })
let afterDiscard = await advertised()
let discardedPush = await pushSame(same.objects)
let discardedOpen = await openCommits()
await releaseSame()
let whileLive = await advertised()
await agent.tool('app_rollback', { ...page1, version: 1 })
let rolledBack = await served()
let afterRollback = await advertised()
// `main` still names the commit, so git has no objects to send.
let mainAfterRollback = await tip('page', MAIN, repeated)
let rollbackPush = await pushSame([])
let rollbackOpen = await openCommits()
await releaseSame()
let servedAgain = await served()
await k.stop()

test('pushing a commit again opens a new draft once its draft was discarded', () => {
  assertStringIncludes(firstPush.text, `ok ${DRAFT}`)
  assertEquals([whileOpen, afterDiscard], [true, false])
  assertStringIncludes(discardedPush.text, `ok ${DRAFT}`)
  assertEquals(discardedOpen, [sameTip])
})

test('pushing a released commit again after a rollback opens a draft that releases', () => {
  assertStringIncludes(rolledBack, '<h1>page one</h1>')
  assertEquals([whileLive, afterRollback], [true, false])
  assertEquals(mainAfterRollback, sameTip)
  assertStringIncludes(rollbackPush.text, `ok ${DRAFT}`)
  assertEquals(rollbackOpen, [sameTip])
  assertStringIncludes(servedAgain, '<h1>page two</h1>')
})

test('a seed changed before the last pushed commit still reaches the store', () => {
  assertStringIncludes(shelfPush.text, `ok ${MAIN}`)
  assertEquals(shelfRows.map((r) => r.shelf_book), [{ title: 'New' }])
})

test('app push authenticates, protects main and preserves the draft SHA through app_deploy', () => {
  assertEquals(anonymous.status, 401)
  assertStringIncludes(protectedMain.text, `ng ${MAIN} push to ${DRAFT}`)
  assertStringIncludes(appPush.text, `ok ${DRAFT}`)
  assertEquals(draftRef, editTip)
  assertEquals(unchanged, oldEast)
  assertStringIncludes(noForce.text, 'non-fast-forward; pull')
  assertEquals(releasedEast, editTip)
})

test('one space push releases changed apps at each incoming SHA and preserves the messages', () => {
  assertStringIncludes(spacePush.text, `ok ${MAIN}`)
  assertEquals(releasedSpace, batchTip)
  assertEquals(released.map((r) => (r.deploy as Comp).commit), [
    batchTip,
    first,
  ])
  assertStringIncludes(notes[0], 'Keep the release note whole.')
  assertStringIncludes(notes[1], 'Keep the release note whole.')
  assertStringIncludes(notes[0], 'Keep this note too.')
  assertStringIncludes(pages[0], '<h1>east three</h1>')
  assertStringIncludes(pages[1], '<h1>west two</h1>')
  assertEquals(oldSpace == sourceSpace, false)
  // Both apps were live, so each release is moved by the push's record
  // alone, with no fence written before it.
  assertEquals(/\bfence;/.test(spacePush.timing), false)
})

test('a refused space push keeps the branch and both serving versions', () => {
  assertStringIncludes(failedPush.text, `ng ${MAIN} west:`)
  assertEquals(afterFailure, batchTip)
  assertStringIncludes(pages[0], '<h1>east three</h1>')
  assertStringIncludes(pages[1], '<h1>west two</h1>')
})

test("a pushed merge keeps the side branch's folder of an app that stands", () => {
  assertStringIncludes(mergePush.text, `ok ${MAIN}`)
  assertEquals(afterMerge, mergeTip)
})

test("a push can't bring an erased app's history back into a space", async () => {
  assertStringIncludes(erasedPage, 'is erased')
  let gone = await blob('<h1>gone one</h1>')
  assert(writer.objects.has(gone))
  assertEquals(cleaned.objects.has(gone), false)
  for (let push of [deliberatePush, pulledPush, resolvedPush]) {
    assertStringIncludes(push.text, `ng ${MAIN}`)
    assertStringIncludes(push.text, 'erased')
    assertStringIncludes(push.text, 'git reset --hard origin/main')
  }
  assertStringIncludes(rebuiltPush.text, 'holds apps/gone')
  assertStringIncludes(rebuiltPush.text, 'git reset --hard origin/main')
  assertEquals(refusedAt, cleaned.head)
  assertStringIncludes(reappliedPush.text, `ok ${MAIN}`)
  assertEquals(later.head, reapplied)
  assertEquals(later.objects.has(gone), false)
  assertEquals(later.objects.has(writer.head), false)
  assert(later.objects.has(await blob('<h1>kept edited</h1>')))
  assertStringIncludes(keptPage, '<h1>kept edited</h1>')
})
