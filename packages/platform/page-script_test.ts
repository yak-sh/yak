import { equal, test, throws } from '@yaks/testing'
import { pageScript, scriptsName } from './page-script.ts'

// A deploy's assets answering each platform script with `say(path)`.
let assets = (say: (path: string) => string) => ({
  fetch: (req: Request) =>
    Promise.resolve(new Response(say(new URL(req.url).pathname))),
})
let worn = async (a: ReturnType<typeof assets>) =>
  /data-yak-scripts="([^"]+)"/.exec(
    (await pageScript(a, '/a/', 1, { badge: null }, (e) => {
      throw e
    })).tags,
  )?.[1]

test('a page names the platform scripts it was served as the release check names them, and a change to any renames them', async () => {
  let before = assets((path) => `void '${path}'`)
  let after = assets((path) =>
    path == '/report.js' ? "void 'fixed'" : `void '${path}'`
  )
  let names = [
    await worn(before),
    await scriptsName(before),
    await scriptsName(after),
  ]
  equal(names[0], names[1])
  equal(names[1] != names[2], true)
})

let calls: string[] = []
let failures: unknown[] = []
let badgeOut = assets((path) => {
  calls.push(path)
  if (path == '/badge.js' && !failures.length) throw Error('unavailable')
  return `void '${path}'`
})
let page = () =>
  pageScript(
    badgeOut,
    '/a/',
    1,
    { badge: '/a/', edit: '/edit', operator: 'Elihu' },
    (e) => failures.push(e),
  )
let partial = await page()
let recovered = await page()

test('a missing badge leaves the reporter, release listener and Operator working', () => {
  equal(failures.length, 1)
  equal(partial.tags.includes("void '/report.js'"), true)
  equal(partial.tags.includes('data-yak-edit="/edit"'), true)
  equal(partial.tags.includes('data-operator-name="Elihu"'), true)
  equal(partial.tags.includes('data-yak-badge'), false)
  equal(partial.hashes.length, recovered.hashes.length - 1)
})

test('the next page recovers the missing script without rereading the others', async () => {
  equal(recovered.tags.includes('data-yak-badge="/a/"'), true)
  equal(calls.filter((path) => path == '/badge.js').length, 2)
  equal(calls.filter((path) => path == '/report.js').length, 1)
  let current = await scriptsName(badgeOut)
  equal(recovered.tags.includes('data-yak-scripts="' + current + '"'), true)
  equal(partial.tags.includes('data-yak-scripts='), true)
  equal(partial.tags.includes('data-yak-scripts="' + current + '"'), false)
})

let faults: unknown[] = []
let external = assets((path) => {
  if (path == '/report.js') throw Error('report unavailable')
  return `void '${path}'`
})
let linked = await pageScript(external, '/a/', 1, {
  badge: null,
  files: (file) => {
    if (file == 'location.js') throw Error('no address')
    return '/' + file
  },
}, (e) => faults.push(e))

test('a page can load a public script by address or fall back to its inline bytes', () => {
  equal(faults.length, 2)
  equal(linked.tags.includes('src="/report.js"'), true)
  equal(linked.tags.includes("void '/location.js'"), true)
  equal(linked.tags.includes('src="/release.js"'), true)
})

test('a release check never advertises an incomplete set as a new deploy', async () => {
  await throws(() => scriptsName(external), 'report unavailable')
})

test('a shared draft follows its release without a signed-in pill when reporting is unavailable', async () => {
  let errors: unknown[] = []
  let { tags } = await pageScript(external, '/a/', 1, {
    badge: null,
    draft: 'preview',
  }, (error) => errors.push(error))
  equal(errors.length, 1)
  equal(tags.includes('data-yak-sidecar'), false)
  equal(tags.includes('data-yak-draft="preview"'), true)
})

test('a draft page is held for its sheets as a release page is', async () => {
  let { tags } = await pageScript(external, '/a/', 1, {
    badge: null,
    draft: 'preview',
  }, () => {})
  equal(tags.indexOf("'visibility', 'hidden'") >= 0, true)
  equal(
    tags.indexOf("'visibility', 'hidden'") < tags.indexOf('data-yak-draft'),
    true,
  )
})
