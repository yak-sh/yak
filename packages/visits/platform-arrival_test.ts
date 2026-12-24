// Which visits an ad network is told of (platform-arrival.ts `conversionOf`).
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { conversionOf } from './platform-arrival.ts'

let BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'

test("an ad's click followed by its network's own crawler tells nobody", () => {
  let landed = (ua: string | null, cf?: object) =>
    Object.assign(
      new Request('https://yaks.app/?fbclid=Ab1&utm_source=meta', {
        headers: ua == null ? {} : { 'user-agent': ua },
      }),
      { cf },
    )
  assertEquals(conversionOf('view', landed(BROWSER))?.told, 'view')
  assertEquals(conversionOf('view', landed(BROWSER, { asn: 32934 })), null)
  assertEquals(conversionOf('signup', landed(BROWSER, { asn: 32934 })), null)
  assertEquals(conversionOf('view', landed('facebookexternalhit/1.1')), null)
  assertEquals(conversionOf('view', landed(null)), null)
})
