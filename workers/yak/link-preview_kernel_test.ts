import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { connector, kernel, owned, plainPage } from './probe.ts'
import { chatPath, managePath } from '@yaks/platform/routes'

let k = await kernel()

// The preview tags a stranger's link to `path` unfurls into, through the
// sign-in it is sent to.
let unfurled = async (host: string, path: string) => {
  let first = await k.at(host, path)
  let to = new URL(first.headers.get('location')!, `https://${host}`)
  let { document } = parseHTML(
    await (await k.at(to.host, to.pathname + to.search)).text(),
  )
  let meta = (key: string) =>
    document.querySelector(
      `meta[${key.startsWith('og:') ? 'property' : 'name'}="${key}"]`,
    )?.getAttribute('content')
  let tags: Record<string, string | null | undefined> = {
    title: document.title,
  }
  for (let key of ['og:title', 'og:description', 'og:image', 'twitter:title']) {
    tags[key] = meta(key)
  }
  return tags
}

test('signed-out links keep sign-in navigation while previewing their destination', async () => {
  for (
    let [path, title] of [
      ['/manage/private-space/connections', 'Connections · yaks.app'],
      [
        chatPath('private-space', '15ae7fb4-dc03-48f8-b3b6-31a62133ccf9'),
        'A conversation with an Operator · yaks.app',
      ],
      ['/manage/account/agents', 'Connect an assistant · yaks.app'],
      ['/admin', 'Platform administration · yaks.app'],
      ['/tv/pair', 'A screen on yaks.app'],
    ]
  ) {
    let first = await k.at('yaks.app', path)
    assert([302, 303].includes(first.status), `${path}: ${first.status}`)
    let to = new URL(first.headers.get('location')!, 'https://yaks.app')
    let login = await k.at(to.host, to.pathname + to.search)
    let { document } = parseHTML(await login.text())
    assertEquals(document.title, title)
    assertEquals(
      document.querySelector('meta[property="og:title"]')?.getAttribute(
        'content',
      ),
      title,
    )
    assertEquals(
      document.querySelector('h1')?.textContent,
      'Sign in or sign up',
    )
    assert(document.querySelector('form[action="/login"]'))
    let original = document.querySelector('input[name="return"]')?.getAttribute(
      'value',
    )
    assertEquals(new URL(original!, 'https://yaks.app').pathname, path)
  }
})

test('a link to a private page of a space names the space and the kind of page, never its content', async () => {
  await owned(k, k.owner.person, 'ridge', 'Ridge Church')
  let agent = connector(k, k.owner.cookie)
  await agent.answer('app_new', {
    space: 'ridge',
    slug: 'ledger',
    title: 'Secret ledger',
    access: 'private',
    blank: true,
  })
  await agent.tool('app_files', {
    space: 'ridge',
    app: 'ledger',
    path: 'index.html',
    content: plainPage('Secret ledger'),
  })
  // Its landing page keeps the name from strangers until its owner shows it.
  for (let path of ['/_yaks/signin', '/ledger/_yaks/signin']) {
    let page = await (await k.at('ridge.yaks.app', path)).text()
    assert(!/Ridge Church|Secret/.test(page), path)
  }
  let card = await k.at(
    'yaks.app',
    '/login?return=https://ridge.yaks.app/ledger/',
  )
  assert(!/Ridge Church|Secret/.test(await card.text()))
  await agent.tool('space_set', { space: 'ridge', public_name: true })
  for (
    let [host, path, title] of [
      ['yaks.app', '/ridge?blocker=need-taxes', 'A to-do for Ridge Church'],
      ['yaks.app', '/ridge', 'Ridge Church'],
      [
        'yaks.app',
        chatPath('ridge', '15ae7fb4-dc03-48f8-b3b6-31a62133ccf9'),
        'A conversation in Ridge Church',
      ],
      [
        'yaks.app',
        managePath('settings', 'ridge'),
        'Settings for Ridge Church',
      ],
      ['ridge.yaks.app', '/ledger/', 'An app in Ridge Church'],
    ]
  ) {
    let tags = await unfurled(host, path)
    let named = `${title} · yaks.app`
    // An app's own sign-in page keeps the space's name in its tab.
    assertEquals(tags, {
      ...tags,
      title: host == 'yaks.app' ? named : 'Sign in to Ridge Church',
      'og:title': named,
      'twitter:title': named,
    })
    assert(!JSON.stringify(tags).match(/Secret|taxes|15ae7fb4/), path)
  }
})
