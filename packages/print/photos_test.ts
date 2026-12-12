import { equal, ok, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { mint, sha256 } from '@yaks/graph'
import { IDBFactory } from 'fake-indexeddb'
import { parseHTML } from 'linkedom'
import { photoPicker } from './photo-client.ts'
import { claimPhotos, photoDoor, photoGroup } from './photos.ts'

let base = 'https://books.example/'
let via = mint()
let file = new File(['a photo'], 'cat.png', { type: 'image/png' })
let blob = sha256('a photo')
let attachment = sha256('private receipt')

test('a photo form keeps the receipt on reload, asks for consent and forgets it after checkout', async () => {
  let draft: string | null = null
  let methods: string[] = []
  let binding = {
    fetch: (path: string, init?: RequestInit) => {
      ok(
        path.endsWith('/blob/' + blob) || path.endsWith('/blob/' + blob + '/1'),
      )
      let method = init!.method!
      methods.push(method)
      return Promise.resolve(
        Response.json(
          method == 'PUT' ? {} : methods.includes('PUT')
            ? {
              eid: blob,
              attachment,
              url: '',
              mime: file.type,
              bytes: file.size,
            }
            : { part: 5242880, need: [1] },
        ),
      )
    },
  }
  let browser = {
    localStorage: {
      getItem: () => draft,
      setItem: (_: string, value: string) => {
        draft = value
      },
      removeItem: () => {
        draft = null
      },
    },
    indexedDB: new IDBFactory(),
    fetch: (url: string, init: RequestInit) => {
      let req = new Request(url, init)
      req.headers.set('origin', base.slice(0, -1))
      req.headers.set('x-yak-via', via)
      return photoDoor(req, binding, url.slice(base.length))
    },
  }
  let { document, Event } = parseHTML('<main></main>')
  let root = document.querySelector('main')!
  let open = () => photoPicker(root, base, 'draft', browser)
  let check = (checked: boolean) => {
    let input = root.querySelector<HTMLInputElement>('input[type=checkbox]')!
    input.checked = checked
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  let choose = (file: File) => {
    let input = root.querySelector<HTMLInputElement>('input[type=file]')!
    ok(input && !input.disabled)
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  let page = open()
  try {
    equal(root.querySelector('input[type=file]'), null)
    check(true)
    equal(await page.value(), undefined)
    choose(new File(['skip'], 'bad.gif', { type: 'image/gif' }))
    await assertRejects(() => page.value(), Error, 'JPEG')
    check(false)
    equal(await page.value(), undefined)
    check(true)
    choose(file)
    let input = await page.value()
    equal(input, {
      draft: browser.localStorage.getItem()!,
      photos: [attachment],
      consent: true,
    })
    page.close()
    page = open()
    await assertRejects(() => page.value(), Error, 'permission')
    check(true)
    equal(await page.value(), input)
    await page.reset()
    equal(await page.value(), undefined)
    equal(draft, null)
    equal(methods, ['POST', 'PUT', 'POST'])
    page.add([file])
    await assertRejects(() => page.value(), Error, 'permission')
    equal(methods, ['POST', 'PUT', 'POST'])
    ok(root.querySelector('img[alt="cat.png"]'))
    page.close()
    page = open()
    await assertRejects(() => page.value(), Error, 'permission')
    equal(methods, ['POST', 'PUT', 'POST'])
    check(true)
    equal((await page.value())?.photos, [attachment])
    equal(methods, ['POST', 'PUT', 'POST', 'POST'])
  } finally {
    page.close()
  }
})

test('the public door binds each upload to the browser and keeps reads, claims and deletion private', async () => {
  let draft = mint(), group = photoGroup({ via }, draft)
  let other = mint()
  let app = {
    fetch: () => {
      throw new Error('unexpected private request')
    },
  }
  let send = (method: string, path: string, owner = via, consent = 'yes') => {
    let route = 'photos/' + draft + '/' + path
    return photoDoor(
      new Request(base + route, {
        method,
        headers: {
          origin: base.slice(0, -1),
          'x-yak-via': owner,
          'x-photo-group': group,
          'x-photo-consent': consent,
        },
      }),
      app,
      route,
    )
  }
  equal((await send('POST', 'blob/' + blob, other)).status, 403)
  equal((await send('POST', 'blob/' + blob, via, '')).status, 403)
  equal((await send('GET', 'image/' + attachment)).status, 404)
  equal((await send('POST', 'claim')).status, 404)
  equal((await send('DELETE', '')).status, 404)
  await assertRejects(
    () => claimPhotos(app, { via }, { draft, photos: [attachment] }, mint()),
    Error,
    'permission',
  )
})
