import { equal, test } from '@yaks/testing'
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
