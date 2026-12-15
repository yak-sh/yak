import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { nativeLooks } from '@yaks/platform/skin-assets'
import { keptSkin, type Skin, skinReader } from './skin.ts'

test('the phone fetches only the selected skin and keeps both appearances offline', async () => {
  let asked: string[] = [], saved = new Map<string, string>()
  let storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  }
  let chosen = 'pencil', worn: Skin[] = []
  let refresh = skinReader(
    'https://yaks.app',
    storage,
    (s) => worn.push(s),
    (url) => {
      let { pathname, searchParams } = new URL(url)
      if (searchParams.get('q') == '.account') {
        return Promise.resolve(
          chosen
            ? Response.json([{ account: { skin: chosen } }])
            : new Response(null, { status: 401 }),
        )
      }
      asked.push(pathname)
      return Promise.resolve(Response.json(nativeLooks(chosen)))
    },
  )
  equal(keptSkin(storage), null)
  await refresh()
  await refresh()
  equal(asked, ['/_skin-pencil.json'])
  equal(worn.length, 1)
  equal(worn[0].light.colors, nativeLooks('pencil').light.colors)
  equal(keptSkin(storage)?.dark.classes, worn[0].dark.classes)
  chosen = ''
  await refresh()
  equal(asked, ['/_skin-pencil.json', '/_skin-clover.json'])
  equal(keptSkin(storage)?.dark.colors, nativeLooks('clover').dark.colors)
})

test('a late response and a failed change both leave the newer choice intact', async () => {
  let slow = Promise.withResolvers<Response>()
  let read = Promise.withResolvers<void>()
  let chosen = 'pencil', worn: Skin[] = []
  let refresh = skinReader(
    '',
    { setItem() {} },
    (s) => worn.push(s),
    async (url) => {
      if (url.includes('?q=')) {
        return Response.json([{
          account: { skin: chosen },
        }])
      }
      if (chosen == 'clover') return Response.json(nativeLooks(chosen))
      if (worn.length) return new Response(null, { status: 503 })
      read.resolve()
      return await slow.promise
    },
  )
  let first = refresh()
  await read.promise
  chosen = 'clover'
  await refresh()
  slow.resolve(Response.json(nativeLooks('pencil')))
  await first
  chosen = 'pencil'
  await assertRejects(refresh)
  equal(worn.map((s) => s.light.colors), [nativeLooks('clover').light.colors])
})
