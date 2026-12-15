// The file door, through the whole kernel (probe.ts `kernel`): a page hands the
// app bytes through the client's `upload`, gets a content-addressed
// address back, and reads the same bytes out of it. What is proved here is
// what C-32675 found missing — there was nowhere to put a photo — plus the
// four edges that make the door safe to hand a person: the same file twice is
// one row, a picture arrives measured, a file over the ceiling is refused in
// words a guest can act on, and a stranger on a `public` app is sent to sign
// in.
import { test, until } from '@yaks/testing'
import { assert, assertEquals, assertMatch } from '@std/assert'
import { browser, connector, kernel, seed, unique } from './probe.ts'
import { START } from '@yaks/blob'
import * as mod from '@yaks/platform/client'
import { unsent, uploads } from '@yaks/client/uploads'
import { IDBFactory } from 'fake-indexeddb'

// A tiny PNG and a tiny JPEG: header bytes a picture would really open with,
// so the mime a page sends is a mime a page means and the door can read the
// size out of them the way it reads one out of a phone's photo (@yaks/blob).
let bytes = (...xs: (number | number[] | string)[]) =>
  new Uint8Array(
    xs.flatMap((x) =>
      typeof x == 'string'
        ? [...x].map((c) => c.charCodeAt(0))
        : typeof x == 'number'
        ? [x]
        : x
    ),
  )

let be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff]
let be32 = (n: number) => [...be16(n >>> 16), ...be16(n & 0xffff)]

let png = bytes(
  '\x89PNG\r\n\x1a\n',
  be32(13),
  'IHDR',
  be32(1600),
  be32(900),
  new Array(24).fill(0).map((_, i) => i),
)

let jpg = bytes(
  0xff,
  0xd8,
  0xff,
  0xc0,
  be16(17),
  8,
  be16(480),
  be16(640),
  new Array(10).fill(7),
)

let hex = async (bytes: Uint8Array<ArrayBuffer>) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

test('a named media upload stays seekable when its metadata changes', async () => {
  let k = await kernel()
  let mediabox = unique('mediabox')
  let them = await seed(k, [{ slug: mediabox, apps: ['player'] }])
  let host = `${mediabox}.yaks.app`
  let path = '/player/api/blob'
  let media = bytes(be32(24), 'ftyp', 'isom', be32(0), 'isom', 'mp41')
  let upload = async (mime: string, name: string) => {
    let res = await k.at(host, path, {
      method: 'POST',
      headers: {
        cookie: them.cookie,
        'content-type': mime,
        'x-yak-name': encodeURIComponent(name),
      },
      body: media,
    })
    assertEquals(res.status, 200)
    return await res.json() as File
  }
  let file = await upload('application/octet-stream', '旅行—draft.MP4')
  assertEquals(file.mime, 'video/mp4')
  let get = (url: string, headers: HeadersInit = {}, method = 'GET') =>
    k.at(host, url, { method, headers })
  let first = await get(file.url)
  assertEquals(first.status, 200)
  assertEquals(first.headers.get('content-type'), 'video/mp4')
  assertMatch(
    first.headers.get('content-disposition') ?? '',
    /filename\*=UTF-8''%E6%97%85/,
  )
  assertEquals(
    first.headers.get('cache-control'),
    'private, max-age=31536000, immutable',
  )
  let etag = first.headers.get('etag')!
  await first.body?.cancel()
  let part = await get(file.url, { range: 'bytes=2-4', 'if-range': etag })
  assertEquals(part.status, 206)
  assertEquals(part.headers.get('content-range'), `bytes 2-4/${media.length}`)
  assertEquals(new Uint8Array(await part.arrayBuffer()), media.slice(2, 5))
  let head = await get(file.url, {}, 'HEAD')
  assertEquals(head.status, 200)
  assertEquals(head.headers.get('content-length'), String(media.length))
  assertEquals(await head.text(), '')

  // A later upload can rename the attachment, but the old URL keeps its
  // original download name and validator.
  let again = await upload('audio/mp4', 'theme.m4a')
  assertEquals(again.eid, file.eid)
  assert(file.url != again.url)
  let changed = await get(again.url, { 'if-none-match': etag })
  assertEquals(changed.status, 200)
  assertEquals(changed.headers.get('content-type'), 'video/mp4')
  assertMatch(changed.headers.get('content-disposition') ?? '', /theme\.m4a/)
  let next = changed.headers.get('etag')!
  assert(next != etag)
  await changed.body?.cancel()
  let oldRange = await get(file.url, { range: 'bytes=2-', 'if-range': etag })
  assertEquals(oldRange.status, 206)
  assertMatch(
    oldRange.headers.get('content-disposition') ?? '',
    /filename\*=UTF-8''%E6%97%85/,
  )
  assertEquals(new Uint8Array(await oldRange.arrayBuffer()), media.slice(2))
  let valid = await get(again.url, { 'if-none-match': next })
  assertEquals(valid.status, 304)
  let alias = await k.at(host, `${path}/${file.eid}`, { redirect: 'manual' })
  assertEquals(alias.status, 302)
  assertEquals(new URL(alias.headers.get('location')!).pathname, again.url)
  let agent = connector(k, them.cookie)
  await agent.tool('app_set', {
    space: mediabox,
    app: 'player',
    access: 'private',
  })
  assertEquals((await get(file.url)).status, 401)
  let owner = await k.at(host, file.url, {
    headers: { cookie: them.cookie },
  })
  assertEquals(owner.status, 200)
  assertEquals(
    owner.headers.get('cache-control'),
    'private, max-age=31536000, immutable',
  )
  await owner.body?.cancel()
})

type File = {
  eid: string
  url: string
  mime: string
  bytes: number
  w?: number
  h?: number
}
type Row = {
  entity: { eid: string }
  attachment?: { mime: string; name: string; blob: string }
  image?: { w: number; h: number }
}

// A 3×2 JPEG with synthetic EXIF camera, date, orientation and GPS tags.
let taggedJpeg = Uint8Array.fromBase64(
  '/9j/4QEKRXhpZgAASUkqAAgAAAAFAA8BAgANAAAAngAAABABAgAMAAAAqwAAABIBAwABAAAABgAA' +
    'AGmHBAABAAAASgAAACWIBAABAAAAaAAAAAAAAAACAAOQAgAUAAAAtwAAABGQAgAHAAAAywAAAAAA' +
    'AAAEAAEAAgACAAAATgAAAAIABQADAAAA0gAAAAMAAgACAAAAVwAAAAQABQADAAAA6gAAAAAAAABQ' +
    'cm9iZSBDYW1lcmEAUHJvYmUgTW9kZWwAMjAyNTowMzowMSAwOToxNTowMAAtMDU6MDAAKgAAAAEA' +
    'AAAeAAAAAQAAAAAAAAABAAAAUwAAAAEAAAAPAAAAAQAAAAAAAAABAAAA/+AAEEpGSUYAAQEAAAEA' +
    'AQAA/9sAQwADAgICAgIDAgICAwMDAwQGBAQEBAQIBgYFBgkICgoJCAkJCgwPDAoLDgsJCQ0RDQ4P' +
    'EBAREAoMEhMSEBMPEBAQ/9sAQwEDAwMEAwQIBAQIEAsJCxAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ' +
    'EBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ/8AAEQgAAgADAwERAAIRAQMRAf/EABQAAQAAAAAA' +
    'AAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgn/' +
    'xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwA91Uwd/9k=',
)

test('a private upload retains EXIF and shares one metadata row across copies', async () => {
  let k = await kernel()
  let slug = unique('metadata')
  let them = await seed(k, [{ slug, apps: ['photos'] }])
  let host = `${slug}.yaks.app`
  let agent = connector(k, them.cookie)
  await agent.tool('app_set', { space: slug, app: 'photos', access: 'private' })
  let page = mod.store(`https://${host}/photos/api/`, {
    fetch: (url, init) => {
      let headers = new Headers(init?.headers)
      headers.set('cookie', them.cookie)
      return k.at(host, url.pathname + url.search, {
        ...init,
        headers: Object.fromEntries(headers),
      })
    },
  })
  let upload = (name: string) =>
    page.upload(new File([taggedJpeg], name, { type: 'image/jpeg' }))
  let [file, copy] = [await upload('first.jpg'), await upload('second.jpg')]
  assertEquals(file.eid, copy.eid)

  let info = await until(async () => {
    await k.settled()
    return await page.metadata(file.eid) ?? undefined
  }, { label: 'the upload metadata scan' })
  assertEquals(info, {
    taken_at: '2025-03-01T09:15:00-05:00',
    camera_make: 'Probe Camera',
    camera_model: 'Probe Model',
    orientation: 6,
    latitude: 42.5,
    longitude: -83.25,
  })
  assertEquals((await page.query('.blob .metadata')).length, 1)
  let [fromAgent] = JSON.parse(
    await agent.tool('graph_query', {
      app: `${slug}/photos`,
      q: `.entity.eid=${file.eid} .blob .metadata`,
    }),
  )
  assertEquals(fromAgent.metadata, info)
  let download = await k.at(host, file.url, {
    headers: { cookie: them.cookie },
  })
  assertEquals(new Uint8Array(await download.arrayBuffer()), taggedJpeg)
  assertEquals((await k.at(host, file.url)).status, 401)
  let query = new URLSearchParams({ q: `.entity.eid=${file.eid} .metadata` })
  let guest = await k.at(host, '/photos/api/query?' + query)
  assertEquals(guest.status, 401)
  page.close()
})

// Stand up empty apps and load the served client before timing the door.
// No bytes or attachment rows exist until the page uploads them in the case.
// The constrained app is a separate fixture: deploying its policy is not an
// upload, and must not dominate the proof that uploads obey that policy.
let pageDoor = await (async () => {
  let k = await kernel()
  let jeff5 = unique('jeff5')
  let them = await seed(k, [{
    slug: jeff5,
    apps: ['photos', 'pictures', 'dropbox'],
  }])
  let agent = connector(k, them.cookie)
  await agent.tool('app_set', { space: jeff5, app: 'dropbox', access: 'open' })
  let pictures = { space: jeff5, app: 'pictures' }
  await agent.tool('app_files', {
    ...pictures,
    files: [{
      path: 'vocab.json',
      content: JSON.stringify({
        blob: { maxLength: 4096, contentMediaType: 'image/*' },
      }),
    }],
  })
  await agent.tool('app_deploy', pictures)
  let mine = browser(k, `${jeff5}.yaks.app`, them.cookie)
  let anyone = browser(k, `${jeff5}.yaks.app`)
  // Open each empty store before measuring uploads; do not prime the door
  // with a file or seed the rows its first real upload is meant to create.
  for (let app of ['photos', 'pictures', 'dropbox']) {
    assertEquals(
      await mod.store(`${mine.origin}/${app}/api/`).query('.attachment'),
      [],
    )
  }
  return { k, jeff5, them, mine, anyone }
})()
// Until `fact` holds of a watch kept live by a subscription.
let watched = async (
  watch: { subscribe: (on: () => void) => () => void },
  fact: () => unknown,
  label: string,
) => {
  let off = watch.subscribe(() => {})
  try {
    await until(fact, { label })
  } finally {
    off()
  }
}

let pngSha = await hex(png)
let page = new TextEncoder().encode('<h1>hi</h1>')
let pageSha = await hex(page)

test('a browser without its upload cache recovers the app’s pending list', async () => {
  let k = await kernel()
  let slug = unique('uploadqueue')
  let them = await seed(k, [{ slug, apps: ['dropbox'] }])
  await connector(k, them.cookie).tool('app_set', {
    space: slug,
    app: 'dropbox',
    access: 'open',
  })
  let host = `${slug}.yaks.app`
  let base = `https://${host}/dropbox/api/`
  let firstDisk = new IDBFactory()
  let held = Promise.withResolvers<void>()
  let open = (indexedDB: IDBFactory, pause = false) =>
    mod.store(base, {
      fetch: (url, init) => {
        let headers = new Headers(init?.headers)
        headers.set('cookie', them.cookie)
        return k.at(host, url.pathname + url.search, {
          ...init,
          headers: Object.fromEntries(headers),
        })
      },
      loadUploads: () =>
        Promise.resolve({
          unsent: () => Promise.resolve([]),
          uploads: (opts) =>
            uploads({
              ...opts,
              indexedDB,
              ask: async (path, init, eid) => {
                if (pause) await held.promise
                init.signal?.throwIfAborted()
                return opts.ask(path, init, eid)
              },
            }),
        }),
    })
  let first = open(firstDisk, true)
  let fresh = open(new IDBFactory())
  let resumed = open(firstDisk)
  try {
    let queue = await first.uploads()
    let pickedAgain = new File([jpg], 'pick-again.jpg', { type: 'image/jpeg' })
    let [kept, cancelled, replaced] = await queue.add([
      {
        file: new File([png], 'cake.png', { type: 'image/png' }),
        path: 'Trip/cake.png',
      },
      new File([jpg], 'cancel.jpg', { type: 'image/jpeg' }),
      pickedAgain,
    ])
    // The pending list is written as the files wait, not before `add`
    // answers: the page stays open until the store holds it.
    await until(
      async () => (await first.query('.pending_upload')).length >= 3,
      { timeout: 10_000, label: 'the pending list in the store' },
    )
    let guest = await k.at(host, '/dropbox/api/query?.pending_upload')
    assertEquals(guest.status, 200)
    assertEquals(await guest.json(), [])
    first.close()
    held.resolve()

    // The store's pending list is read once the queue is open.
    let recovered = await fresh.uploads()
    await recovered.ready
    let missing = recovered.watch()
    await watched(missing, () => missing.value.length == 3, 'the pending list')
    assertEquals(
      missing.value.map((b) => [
        b.upload.path,
        b.upload.bytes,
        b.upload_failed?.missing,
      ]).sort(),
      [
        ['Trip/cake.png', png.byteLength, true],
        ['cancel.jpg', jpg.byteLength, true],
        ['pick-again.jpg', jpg.byteLength, true],
      ].sort(),
    )
    await recovered.cancel(cancelled)
    assertEquals(
      missing.value.map((b) => b.entity.eid).sort(),
      [kept, replaced].sort(),
    )

    let uploaded = (watch: ReturnType<typeof recovered.watch>, eid: string) => {
      let done = Promise.withResolvers<void>()
      let check = () => {
        let row = watch.value.find((b) => b.entity.eid == eid)
        if (row?.upload_result?.attachment == eid) done.resolve()
        if (row?.upload_failed && !row.upload_failed.missing) {
          done.reject(new Error(row.upload_failed.reason))
        }
      }
      let off = watch.subscribe(check)
      check()
      return done.promise.finally(off)
    }
    assertEquals(await recovered.add([pickedAgain]), [replaced])
    await uploaded(missing, replaced)

    let continuing = await resumed.uploads()
    await continuing.ready
    await uploaded(continuing.watch(), kept)
    assertEquals(await resumed.query('.pending_upload'), [])
    let attachments = await resumed.query('.attachment')
    assertEquals(
      attachments.map((b: { entity: { eid: string } }) => b.entity.eid).sort(),
      [kept, replaced].sort(),
    )
    let direct = await k.at(host, `/dropbox/api/blob/${pngSha}`)
    assertEquals(direct.status, 302)
  } finally {
    held.resolve()
    first.close()
    fresh.close()
    resumed.close()
  }
})

test('a page sends what an earlier visit left, unasked, and keeps a photo chosen offline', async () => {
  let k = await kernel()
  let slug = unique('leftunsent')
  let them = await seed(k, [{ slug, apps: ['photos'] }])
  let host = `${slug}.yaks.app`
  let indexedDB = new IDBFactory()
  // `reach` is what of the app the connection gets to.
  let open = (reach: (path: string) => boolean) =>
    mod.store(`https://${host}/photos/api/`, {
      indexedDB,
      // Uploads go by fetch; the live socket stays connecting.
      connect: () => ({
        readyState: 0,
        send: () => {},
        close: () => {},
        addEventListener: () => {},
      }),
      fetch: (url, init) => {
        if (!reach(url.pathname)) {
          return Promise.reject(new TypeError('Failed to fetch'))
        }
        let headers = new Headers(init?.headers)
        headers.set('cookie', them.cookie)
        return k.at(host, url.pathname + url.search, {
          ...init,
          headers: Object.fromEntries(headers),
        })
      },
      loadUploads: () => Promise.resolve({ unsent, uploads }),
    })
  let photo = (name: string, bytes: Uint8Array<ArrayBuffer>) =>
    new File([bytes], name, { type: 'image/png' })

  // The connection drops after the page opens: the photo waits in the queue.
  let first = open((path) => !path.includes('/api/blob'))
  let second, third
  try {
    await (await first.uploads()).add([photo('cake.png', png)])
    first.close()

    // A visit with no connection at all still takes a photo.
    second = open(() => false)
    let offline = await second.uploads()
    await offline.add([photo('cake2.png', jpg)])
    second.close()

    // Back online, a page that never opens its uploads sends both.
    let online = third = open(() => true)
    let sent = await until(async () => {
      let sent = await online.query('.attachment')
      return sent.length >= 2 && sent
    }, { timeout: 5_000, label: 'both attachments sent' })
    assertEquals(sent.length, 2)
  } finally {
    first.close()
    second?.close()
    third?.close()
  }
})

test('a named upload committed during a reload reopens as completed', async () => {
  let k = await kernel()
  let slug = unique('uploadreceipt')
  let them = await seed(k, [{ slug, apps: ['photos'] }])
  let host = `${slug}.yaks.app`
  let indexedDB = new IDBFactory()
  let sent = Promise.withResolvers<Response>()
  let reply = Promise.withResolvers<void>()
  let posts = 0
  let open = (interrupt = false) =>
    mod.store(`https://${host}/photos/api/`, {
      fetch: async (url, init) => {
        let headers = new Headers(init?.headers)
        headers.set('cookie', them.cookie)
        let answer = await k.at(host, url.pathname + url.search, {
          ...init,
          headers: Object.fromEntries(headers),
        })
        // The receipt: where a file in parts stands, once it is whole.
        let receipt = /\/api\/blob\/[0-9a-f]{64}$/.test(url.pathname) &&
          init?.method == 'POST' && !!(await answer.clone().json()).attachment
        if (receipt) {
          posts++
          if (interrupt) {
            sent.resolve(answer.clone())
            await reply.promise
            init?.signal?.throwIfAborted()
          }
        }
        return answer
      },
      loadUploads: () =>
        Promise.resolve({
          unsent: () => Promise.resolve([]),
          uploads: (opts) => uploads({ ...opts, indexedDB }),
        }),
    })
  let first = open(true), next = open()
  try {
    let queue = await first.uploads('crop-photos')
    let [eid] = await queue.add([
      new File([png], 'cake.png', {
        type: 'image/png',
      }),
    ])
    let response = await sent.promise
    assertEquals(response.status, 200)
    let { eid: blob, attachment, mime, bytes, w, h } = await response.json()
    first.close()
    reply.resolve()

    let reopened = await next.uploads('crop-photos')
    await reopened.ready
    let watch = reopened.watch()
    await watched(
      watch,
      () => watch.value[0]?.upload_result,
      'the upload result',
    )
    let [row] = watch.value
    assertEquals(row.entity.eid, eid)
    assertEquals(row.upload_result, {
      blob,
      attachment,
      mime,
      bytes,
      w,
      h,
      url: `/photos/api/blob/${blob}`,
    })
    assertEquals(posts, 1)
  } finally {
    reply.resolve()
    first.close()
    next.close()
  }
})

test('a small upload is one trip to the bucket', async () => {
  let k = await kernel()
  let slug = unique('tripbox')
  let them = await seed(k, [{ slug, apps: ['photos'] }])
  let trips = async (body: Uint8Array<ArrayBuffer>) => {
    let res = await k.at(`${slug}.yaks.app`, '/photos/api/blob', {
      method: 'POST',
      headers: { cookie: them.cookie, 'content-type': 'image/jpeg' },
      body,
    })
    assertEquals(res.status, 200)
    await res.body?.cancel()
    return /(?:^|, )r2;dur=(\d+)/.exec(res.headers.get('server-timing')!)?.[1]
  }
  assertEquals(await trips(jpg), '1')
  assertEquals(await trips(jpg), '1', 'the same file again')
})

test('the file door: a page uploads bytes and gets an address', async () => {
  let { k, jeff5, them, mine, anyone } = pageDoor
  try {
    let store = mod.store(`${mine.origin}/photos/api/`)

    assertEquals(await store.query('.attachment'), [])

    // The guide's own two lines: a file in, its address back.
    let file: File = await store.upload(
      new File([png], 'cake.png', { type: 'image/png' }),
    )
    assertEquals(file.eid, pngSha)
    assertEquals(file.mime, 'image/png')
    assertEquals(file.bytes, png.byteLength)
    assertMatch(
      file.url,
      new RegExp(`^/photos/api/blob/${file.eid}/[0-9a-f]{64}$`),
    )
    // …and what the picture measures, read off its header in the door: the
    // page that just picked it can hold its space open before it renders.
    assertEquals([file.w, file.h], [1600, 900])

    // The bytes come back whole, as what they are, kept by this browser — a
    // representation's address can never name different bytes or headers.
    let got = await fetch(`${mine.origin}${file.url}`)
    assertEquals(got.status, 200)
    assertEquals(got.headers.get('content-type'), 'image/png')
    assertEquals(
      got.headers.get('cache-control'),
      'private, max-age=31536000, immutable',
    )
    assertEquals(new Uint8Array(await got.arrayBuffer()), png)

    // And it is a row: the app's own store knows what the file is called, and
    // an ordinary listing shows the file and not the bytes behind it — a
    // doc's body is a blob row too, and nobody saved that.
    let files: Row[] = await store.query('.attachment')
    assertEquals(files.length, 1)
    assertEquals(files[0].attachment?.blob, file.eid)
    assertEquals(files[0].attachment?.mime, 'image/png')
    assertEquals(files[0].attachment?.name, 'cake.png')

    // The same bytes again are the same file: one address, one row, renamed
    // by whatever the page calls them the second time.
    let again: File = await store.upload(
      new File([png], 'the cake.png', { type: 'image/png' }),
    )
    assertEquals(again.eid, file.eid)
    let one: Row[] = await store.query('.attachment')
    assertEquals(one.length, 1)
    assertEquals(one[0].entity.eid, files[0].entity.eid)
    assertEquals(one[0].attachment?.name, 'the cake.png')

    // …and a third that names nothing keeps the name it had: the same file is
    // the same file, whatever a canvas had to call it.
    await store.upload(new Blob([png], { type: 'image/png' }))
    let still: Row[] = await store.query('.attachment')
    assertEquals(still.length, 1)
    assertEquals(still[0].attachment?.name, 'the cake.png')

    // Another kind of picture states its size another way, and the door reads
    // that one too; a file that is not a picture says nothing, and gets no
    // `image` rather than a guess.
    let shot: File = await store.upload(
      new File([jpg], 'ring.jpg', { type: 'image/jpeg' }),
    )
    assertEquals([shot.w, shot.h], [640, 480])
    let list: File = await store.upload(
      new File([new TextEncoder().encode('aunt mary\n')], 'guests.txt', {
        type: 'text/plain',
      }),
    )
    assertEquals([list.w, list.h], [undefined, undefined])
    // The size sits on the content row, at the sha a photo row points at, so
    // a wall reads it by the eid it already holds.
    let sizes = new Map(
      (await store.query('.image') as Row[]).map((
        r,
      ) => [r.entity.eid, r.image]),
    )
    assertEquals(sizes.size, 2)
    assertEquals(sizes.get(file.eid), { w: 1600, h: 900 })
    assertEquals(sizes.get(shot.eid), { w: 640, h: 480 })
    assertEquals(sizes.get(list.eid), undefined)

    // A row of the app's own that points at the bytes — the guide's photo.
    await store.apply({ comment: { target: file.eid } })
    let [aimed] = await store.query('.comment')
    assertEquals(aimed.comment.target, file.eid)
    // …and the guide's look-before-you-write: a row already aimed at these
    // bytes, so a second send does not put the same photo on the wall twice.
    assertEquals(
      (await store.query(`.comment.target=${file.eid}`) as Row[]).length,
      1,
    )

    // A stranger on a `public` app may look at the bytes and may not add any:
    // the write rule is the app's own, and the refusal says where to sign in.
    let strangers = mod.store(`${anyone.origin}/photos/api/`)
    let no = await strangers.upload(
      new File([png], 'theirs.png', { type: 'image/png' }),
    ).catch((e: Error & { signIn?: string }) => e)
    assert(no instanceof Error)
    assertEquals(no.message, 'sign in to change this app')
    assertMatch(no.signIn ?? '', /^https:\/\/yaks\.app\/login\?return=/)
    assertEquals(
      (await fetch(`${anyone.origin}${file.url}`)).status,
      200,
    )

    // On an `open` app, though, a stranger is a writer: the door that lets
    // anyone with the link save a row lets them put a photo beside it.
    let open = mod.store(`${anyone.origin}/dropbox/api/`)
    let theirs: File = await open.upload(
      new File([new Uint8Array([1, 2, 3])], 'theirs.bin'),
    )
    assert(theirs.eid != file.eid)
    assertEquals(theirs.mime, 'application/octet-stream')

    // The app says which files it takes, in its vocab.json, and every upload
    // is held to it: its size, and its type as read off the bytes, whatever
    // the upload calls it.
    store = mod.store(`${mine.origin}/pictures/api/`)
    let said = (f: Blob) => store.upload(f).catch((e: Error) => e.message)
    // (Not `page`'s bytes, which the door keeps once whole: they are sent in
    // parts by hand below.)
    let notPicture = new TextEncoder().encode('<p>not a picture</p>')
    assertEquals(
      await said(new File([notPicture], 'cake.png', { type: 'image/png' })),
      'this app takes image/*, and this file is application/octet-stream',
    )
    assertEquals(
      await said(new File([new Uint8Array(4097)], 'big.png')),
      'this app takes files of at most 4 KB',
    )
    assertEquals((await store.upload(new File([jpg], 'ok.jpg'))).eid, shot.eid)
    // In parts too: too big when it begins, and the wrong type once whole.
    // Completed bytes remain private and recoverable after admission refuses them.
    let parts = (sha: string, init: RequestInit) =>
      k.at(`${jeff5}.yaks.app`, `/pictures/api/blob/${sha}`, {
        ...init,
        headers: { cookie: them.cookie, ...init.headers },
      })
    let begin = (sha: string, bytes: number) =>
      parts(sha, { method: 'POST', body: JSON.stringify({ bytes }) })
    assertEquals((await begin('a'.repeat(64), 4097)).status, 413)
    let sha = pageSha
    assertEquals(await (await begin(sha, page.length)).json(), {
      part: 8 * 1024 * 1024,
      need: [1],
    })
    let sent = await parts(`${sha}/1`, {
      method: 'PUT',
      headers: { 'x-yak-state': START, 'content-length': `${page.length}` },
      body: page,
    })
    assertEquals(sent.status, 200, await sent.text())
    assertEquals((await begin(sha, page.length)).status, 415)
    assertEquals((await begin(sha, page.length)).status, 415)
    assertEquals((await parts(sha, { method: 'GET' })).status, 404)

    // When the app takes that type, retrying admits the retained whole without
    // asking the sender to produce its bytes again.
    let agent = connector(k, them.cookie)
    await agent.tool('app_files', {
      space: jeff5,
      app: 'pictures',
      files: [{
        path: 'vocab.json',
        content: JSON.stringify({ blob: { maxLength: 4096 } }),
      }],
    })
    await agent.tool('app_deploy', { space: jeff5, app: 'pictures' })
    let recovered = await begin(sha, page.length)
    assertEquals(recovered.status, 200)
    let kept = await recovered.json() as File
    let body = await k.at(`${jeff5}.yaks.app`, kept.url, {
      headers: { cookie: them.cookie },
    })
    assertEquals(body.status, 200)
    assertEquals(new Uint8Array(await body.arrayBuffer()), page)
  } finally {
    await mine.stop()
    await anyone.stop()
    await k.stop()
  }
})
