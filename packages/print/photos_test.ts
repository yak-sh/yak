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

let form = (binding: Parameters<typeof photoDoor>[1], offline = false) => {
  let draft: string | null = null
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
      if (offline) {
        offline = false
        throw new TypeError('Network lost')
      }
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
  let paste = (photo: File) => {
    let event = new Event('paste', { bubbles: true, cancelable: true })
    Object.assign(event, { clipboardData: { files: [photo] } })
    root.querySelector('.Drop_Zone')!.dispatchEvent(event)
    ok(event.defaultPrevented)
  }
  return { open, check, choose, paste, root, draft: () => draft }
}

test('a photo form keeps the receipt on reload, asks for consent and forgets it after checkout', async () => {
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
  let { open, check, choose, root, draft } = form(binding)
  let page = open()
  try {
    ok(root.querySelector('input[type=file]'))
    equal(await page.value(), undefined)
    choose(new File(['skip'], 'bad.gif', { type: 'image/gif' }))
    await assertRejects(() => page.value(), Error, 'JPEG')
    root.querySelector<HTMLButtonElement>('[data-error-dismiss]')!.click()
    equal(await page.value(), undefined)
    choose(file)
    await assertRejects(() => page.value(), Error, 'permission')
    equal(methods, [])
    check(true)
    let input = await page.value()
    equal(input, {
      draft: draft()!,
      photos: [attachment],
      consent: true,
    })
    page.close()
    page = open()
    await assertRejects(() => page.value(), Error, 'permission')
    check(true)
    equal(await page.value(), input)
    check(false)
    await assertRejects(() => page.value(), Error, 'permission')
    await page.reset()
    equal(await page.value(), undefined)
    equal(draft(), null)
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

test('a lost connection opening the queue keeps a pasted photo for retry', async () => {
  let { root, open, paste } = form({
    fetch: () => {
      throw Error('The photo has no consent')
    },
  }, true)
  let page = open()
  try {
    paste(file)
    await assertRejects(() => page.value(), Error, 'retry')
    root.querySelector<HTMLButtonElement>('button')!.click()
    await assertRejects(() => page.value(), Error, 'permission')
    ok(root.querySelector('img[alt="cat.png"]'))
  } finally {
    page.close()
  }
})

test('a pasted photo resumes at its missing part after the book closes during upload', async () => {
  let part = 1024 * 1024
  let image = new File([new Uint8Array(part + 10)], 'pet.png', {
    type: 'image/png',
  })
  let next = Promise.withResolvers<void>()
  let delayed = Promise.withResolvers<Response>()
  let puts: number[] = [], need = [1, 2]
  let { open, check, paste, root } = form({
    fetch: async (path, init) => {
      if (init?.method == 'PUT') {
        let n = Number(path.split('/').at(-1))
        puts.push(n)
        if (puts.length == 2) {
          next.resolve()
          return await delayed.promise
        }
        need = need.filter((i) => i != n)
        return Response.json({})
      }
      return Response.json(
        need.length ? { part, need } : {
          eid: path.split('/').at(-1),
          attachment,
          url: '',
          mime: image.type,
          bytes: image.size,
        },
      )
    },
  })
  let page = open()
  try {
    paste(image)
    await assertRejects(() => page.value(), Error, 'permission')
    equal(puts, [])
    check(true)
    let sending = page.value()
    await next.promise
    page.close()
    await assertRejects(() => sending, Error, 'closed')
    delayed.resolve(Response.json({}))
    page = open()
    await assertRejects(() => page.value(), Error, 'permission')
    ok(root.querySelector('img[alt="pet.png"]'))
    equal(puts, [1, 2])
    check(true)
    equal((await page.value())?.photos, [attachment])
    equal(puts, [1, 2, 2])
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
