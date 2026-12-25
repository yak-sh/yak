import { ok, test } from '@yaks/testing'
import { pageDestinations } from '@yaks/dashboard/jump-pages'
import { parseHTML } from 'linkedom'
import { page } from './connections_fixture_test.ts'

let ada = { slug: 'ada', title: 'Ada', owner: true, own: true, operator: 'Ash' }

test("site search's Connections sections land on visible anchors", () => {
  let { document } = parseHTML(`<body>${page().outerHTML}</body>`)
  let anchors = pageDestinations({
    spaces: [ada],
    admin: false,
    signedIn: true,
    shops: true,
  }).map((i) => new URL(i.href, 'https://yaks.app'))
    .filter((u) => u.pathname == '/manage/ada/connections' && u.hash)
  ok(anchors.length)
  for (let { hash, href } of anchors) {
    let section = document.getElementById(hash.slice(1))
    ok(section && !section.closest('[hidden]'), href)
  }
})
