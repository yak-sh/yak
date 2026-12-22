// A Save through the apex's pencil door reaches the home release and the
// pages Site serves from it, without waiting for another site build.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { format, read } from '@yaks/copy'
import { NAMES } from '@yaks/platform/plans'
import { connector, fresh } from './probe.ts'
import { COPY } from './site/copy.ts'
import { drawn } from './site/mod.ts'

let purged: string[] = []
let k = await fresh({}, (env) => {
  env.PURGER = {
    idFromName: () => 'purger',
    get: () => ({
      purge: (tags) => Promise.resolve(void purged.push(...tags)),
    }),
  }
})
let platform = (await k.dir.platform())!
let home = { space: platform.slug, app: 'home' }
let agent = connector(k, k.owner.cookie)
await agent.tool('app_new', {
  space: home.space,
  slug: home.app,
  title: 'Home',
  access: 'public',
  blank: true,
})
let pages = drawn()
let config = '{"assets":{"not_found_handling":"none"}}'
await agent.tool('app_files', {
  ...home,
  files: [
    ...['style-guide.html', 'index.html', 'help.html'].map((path) => ({
      path,
      content: pages[path],
    })),
    { path: 'wrangler.jsonc', content: config },
    { path: 'copy.json', content: format(COPY) },
  ],
})
await agent.tool('app_deploy', home)
await k.settled()
let app = (await k.dir.app(platform, 'home'))!
let frame = '/style-guide'
let key = 'style-guide.components.window.preview'
let readPage = async (path: string) => {
  let response = await k.at(k.host, path, {
    // The crawler reads the canonical home, not a visitor's variant.
    headers: { 'user-agent': 'Googlebot' },
  })
  let html = await response.text()
  assertEquals(response.status, 200, html.slice(0, 1000))
  return { document: parseHTML(html).document, headers: response.headers }
}
let post = async (door: string, body: object) => {
  let reply = await k.at(k.host, `/home/api/${door}`, {
    method: 'POST',
    headers: { cookie: k.owner.cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  let text = await reply.text()
  assertEquals(reply.status, 200, text)
  return JSON.parse(text)
}
let sentence = async (want: string) => {
  let { document, headers } = await readPage(frame)
  assertEquals(
    document.querySelector(`[data-copy="${key}"]`)?.textContent,
    want,
  )
  let iframe = document.querySelector('iframe.Window_Frame')!
  let preview = parseHTML(iframe.getAttribute('srcdoc')!).document
  assertEquals(preview.querySelector('p')?.textContent, want)
  assert(!preview.querySelector('script'))
  assertEquals(
    document.querySelector('meta[name="robots"]')?.getAttribute('content'),
    'noindex, follow',
  )
  return headers
}
let json = async (path: string) =>
  JSON.parse(
    (await readPage(path)).document.querySelector(
      'script[type="application/ld+json"]',
    )!.textContent!,
  )

let old = read(COPY, key)!
let newSentence =
  `A "new" & <strong>literal</strong> preview </p><script>bad</script>.`
let credit = 'A changed credit in the Pro offer.'
let question = 'What can I ask for now?'

test('a Save updates the embedded preview, home offers and FAQ from one release, and Undo restores the preview', async () => {
  let tags = (await sentence(old)).get('cache-tag')?.split(',') ?? []
  let tag = `app:${app.eid}`
  assert(tags.includes(tag), tags.join(','))
  purged.length = 0
  let { version, keys } = await post('save', {
    message: 'Refresh the preview and explain what visitors get.',
    copy: {
      [key]: newSentence,
      'home.cost.pro.credit': credit,
      'help.ask.title': question,
    },
  })
  assert(keys.includes(key))
  await k.settled()
  assert(purged.includes(tag), purged.join(','))
  await sentence(newSentence)
  let info = (await json('/'))['@graph'].find(
    (node: { '@type': string }) => node['@type'] == 'SoftwareApplication',
  )
  assertStringIncludes(
    info.offers.find((offer: { name: string }) => offer.name == NAMES.pro)
      .description,
    credit,
  )
  let faq = await json('/help')
  assert(faq.mainEntity.some((item: { name: string }) => item.name == question))
  assertEquals((await post('save/undo', { version })).version, app.version)
  await k.settled()
  await sentence(old)
})
