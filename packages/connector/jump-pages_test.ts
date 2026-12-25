import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { pageDestinations } from '@yaks/dashboard/jump-pages'
import { page, viewAt } from './agents_fixture_test.ts'

let spaces = [{ slug: 'ada', title: 'Garden', owner: true, own: true }]
let pages: Record<string, string> = {
  '/manage/account/agents': page(viewAt(), []).outerHTML,
  '/manage/ada/new': page(viewAt('new'), []).outerHTML,
}

test('section results for the agent pages land on visible anchors', () => {
  let found = new Set<string>()
  let at = { spaces, admin: false, signedIn: true, shops: true }
  for (let { href } of pageDestinations(at)) {
    let { hash, pathname } = new URL(href, 'https://yaks.app')
    if (!hash || !(pathname in pages)) continue
    found.add(pathname)
    let { document } = parseHTML(`<body>${pages[pathname]}</body>`)
    let section = document.getElementById(hash.slice(1))
    ok(section && !section.closest('[hidden]'), href)
  }
  equal(found.size, Object.keys(pages).length)
})
