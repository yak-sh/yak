// The route a public page is served by, read off the directory's rows.
import { equal, test } from '@yaks/testing'
import { routePage } from './directory-route.ts'

let page = (parts: Record<string, unknown>) =>
  routePage(
    JSON.stringify([{
      entity: { eid: 'a' },
      app: { slug: 'menu', access: 'public' },
      ...parts,
    }]),
    'checks',
    'menu',
  ).app

test("a public page's route names its app's splash once one is drawn", () => {
  equal(page({ app_splash: { key: 'f1ff', dark: true } })?.splash, {
    key: 'f1ff',
    dark: true,
  })
  equal(page({ app_splash: { key: 'f1ff' } })?.splash, {
    key: 'f1ff',
    dark: false,
  })
  equal(page({ app_splash: { requested: '2026-12-25' } })?.splash, undefined)
  equal(page({})?.splash, undefined)
})
