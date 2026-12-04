import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { appStyles, KIT_BORN } from './app-styles.ts'

let page = (html: string) =>
  new Response(html, { headers: { 'content-type': 'text/html' } })
let kitOf = async (html: string, born?: string) => {
  let woven = await appStyles(
    page(html),
    'https://ada.yaks.app/box/',
    { mount: '/box/', born },
    'https://yaks.app',
  ).text()
  return woven.match(/data-yak-app-controls[^>]*\/(_app-[a-z]+\.css)"/)
    ?.[1]
}

let plain = '<html><head></head><body><button>Save</button></body></html>'
let named = '<html data-yak-kit><head></head><body></body></html>'

test('an app born since the kit has its controls above its own on every page', async () => {
  for (
    let [html, born, sheet] of [
      [plain, KIT_BORN, '_app-controls.css'],
      [plain, '2026-12-05T00:00:00.000Z', '_app-controls.css'],
      [plain, '2026-11-01T00:00:00.000Z', '_app-defaults.css'],
      [plain, undefined, '_app-defaults.css'],
      [named, '2026-11-01T00:00:00.000Z', '_app-controls.css'],
    ] as const
  ) assertEquals(await kitOf(html, born), sheet, `${born} ${html}`)
})
