import {
  commitBody,
  concat,
  DIR,
  DRAFT,
  FILE,
  MAIN,
  mark,
  type Obj,
  oid,
  pack,
  pkt,
  treeBody,
} from '@yaks/git'
import { line } from '@yaks/query'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import { connector, kernel, meta, seed, unique } from './probe.ts'
import type { Comp } from '@yaks/graph'

let k = await kernel()
let space = unique('git-push')
let merged = unique('git-merge')
let { cookie, eids } = await seed(k, [
  { slug: space, apps: ['east', 'west'] },
  { slug: merged, apps: ['north'] },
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
  return { status: response.status, text: await response.text() }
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
    app: async (page: string) =>
      dir({ 'index.html': await add('blob', utf8.encode(page)) }, FILE),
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
let pages = await Promise.all(
  ['east', 'west'].map(async (app) => (await k.at(host, `/${app}/`)).text()),
)
await k.stop()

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
