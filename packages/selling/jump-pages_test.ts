import { ok, test } from '@yaks/testing'
import { pageDestinations } from '@yaks/dashboard/jump-pages'
import { parseHTML } from 'linkedom'
import { renderToStaticMarkup } from 'react-dom/server'
import { donationFunds } from './payment-view.ts'
import {
  billingRows,
  billingShown,
  page as billing,
} from '../billing/plan_fixture_test.ts'
import { page, paymentRows, paymentShown } from './payment_fixture_test.ts'

let spaces = [{ slug: 'ada', title: 'Garden', owner: true, own: true }]
let pages = {
  '/manage/ada/billing': billing(
    billingShown(),
    billingRows({
      allowances: {
        limits: {},
        budget: { spent: 0, held: 0, estimated: 0, limit: 1 },
        read: null,
      },
    }),
  ).outerHTML,
  '/manage/ada/selling': page(
    paymentShown(),
    paymentRows({
      selling: {
        state: 'none',
        house: false,
        linkable: false,
        provider: 'Paybox',
      },
    }),
  ).outerHTML + renderToStaticMarkup(donationFunds('Loading…')),
}

test('billing and selling section results land on visible anchors', () => {
  let found = pageDestinations({
    spaces,
    admin: false,
    signedIn: true,
    shops: true,
  })
  for (let [path, html] of Object.entries(pages)) {
    let { document } = parseHTML(`<body>${html}</body>`)
    let hashes = found.map((i) => new URL(i.href, 'https://yaks.app'))
      .filter((u) => u.pathname == path && u.hash)
    ok(hashes.length, path)
    for (let { hash, href } of hashes) {
      let section = document.getElementById(hash.slice(1))
      ok(section && !section.closest('[hidden]'), href)
    }
  }
})
