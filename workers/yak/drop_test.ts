// Deploying by dropping a file, through the whole kernel (T-34230). The point of the
// door is that it needs no assistant and no script, so the test is a plain
// multipart POST — what a `<form>` sends — and it reads the page that comes
// back, the way whoever dropped the file would.
//
// What has to hold: a zip becomes an app at its own address, one index.html is
// an app too, the same name again is an UPDATE and a version later, and the
// three refusals are sentences on a page rather than a stack trace — a path
// out of the app, more than the ceiling, and nobody signed in.
import { bucketObjects } from '@yaks/blob'
import { type Packed, zipped } from '../../packages/blob/zipped_fixture.ts'
import { memoryBucket } from '../../packages/blob/testing.ts'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { testing } from '../../packages/release/app-tests_testing.ts'
import { received } from '@yaks/release/app-drop'
import { connector, fresh, kernel, seed, signIn, unique } from './probe.ts'
import { managePath } from '@yaks/platform/routes'
import { addressed } from '@yaks/platform/versions'

// The form a browser sends: the file under `file`, the name beside it.
let drops = (
  k: Awaited<ReturnType<typeof kernel>>,
  host: string,
  file: File,
  slug?: string,
  cookie?: string,
  origin?: string,
) => {
  let form = new FormData()
  form.set('file', file)
  form.set('message', 'Release the website files in this upload.')
  if (slug != null) form.set('slug', slug)
  return k.at(host, '/deploy', {
    method: 'POST',
    body: form,
    headers: { ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) },
  })
}

let zip = async (name: string, entries: Packed[]) =>
  new File([await zipped(entries)], name, { type: 'application/zip' })

test('a dropped zip becomes an app at its own address', async () => {
  let k = await kernel()
  let jeff14 = unique('jeff14')
  let host = `${jeff14}.yaks.app`
  try {
    let them = await seed(k, [{ slug: jeff14, apps: [] }])
    // A zip made from a folder, which is how one is made: every entry sits
    // under `recipes/`, and the app is already called recipes.
    let file = await zip('recipes.zip', [
      { path: 'recipes/' },
      { path: 'recipes/index.html', content: '<h1>Lemon cake</h1>' },
      { path: 'recipes/style.css', content: 'body { color: teal }' },
      { path: 'recipes/__MACOSX/._index.html', content: 'junk' },
    ])
    let out = await drops(k, host, file, '', them.cookie)
    assertEquals(out.status, 200)
    let page = await out.text()
    // The answer is the page: the address, and what went in.
    assertStringIncludes(page, `https://${host}/recipes/`)
    assertStringIncludes(page, 'index.html')
    assertStringIncludes(page, 'style.css')
    assert(!page.includes('__MACOSX'), page)
    // A new drop is private. Its owner can open the new app and stylesheet
    // at the reported address with the folder prefix gone.
    let cold = await k.at(host, '/recipes/', { redirect: 'manual' })
    assertEquals(cold.status, 303)
    assertStringIncludes(
      cold.headers.get('location') ?? '',
      '/_yaks/signin?return=',
    )
    let headers = { cookie: them.cookie }
    let live = await k.at(host, '/recipes/', { headers })
    assertEquals(live.status, 200)
    assertStringIncludes(await live.text(), 'Lemon cake')
    let css = await k.at(host, '/recipes/style.css', { headers })
    assertEquals(css.status, 200)
    assertStringIncludes(await css.text(), 'teal')

    // Dropping the same name again releases the next version and keeps the
    // app's chosen public access.
    await connector(k, them.cookie).tool('app_set', {
      space: jeff14,
      app: 'recipes',
      access: 'public',
    })
    let again = await drops(
      k,
      host,
      await zip('recipes.zip', [
        {
          path: 'index.html',
          content: '<h1>Lemon drizzle</h1>',
          deflate: true,
        },
      ]),
      'recipes',
      them.cookie,
    )
    assertEquals(again.status, 200)
    assertStringIncludes(await again.text(), 'Version 2')
    assertStringIncludes(
      await (await k.at(host, '/recipes/')).text(),
      'Lemon drizzle',
    )
  } finally {
    await k.stop()
  }
})

// The other door a wasm-compiled worker can arrive by (T-34263). A zip is the
// natural way one travels — the compiler wrote a `.wasm` and a `.js` beside
// it — so what has to hold here is that the bytes survive the trip: a drop
// carries a file that is not text through unchanged, and the deploy behind it
// is the same `app_deploy` that walks worker.js's imports.
test('a dropped zip carries a worker and the wasm it imports', async () => {
  let k = await kernel()
  let jeff15 = unique('jeff15')
  try {
    let them = await seed(k, [{ slug: jeff15, apps: [] }])
    let wasm = Deno.readFileSync(
      new URL('./fixtures/add.wasm', import.meta.url),
    )
    let out = await drops(
      k,
      `${jeff15}.yaks.app`,
      await zip('adder.zip', [
        { path: 'index.html', content: '<h1>2 + 3</h1>' },
        {
          path: 'worker.js',
          content: Deno.readFileSync(
            new URL('./fixtures/worker.js', import.meta.url),
          ),
        },
        { path: 'add.wasm', content: wasm, deflate: true },
      ]),
      'adder',
      them.cookie,
    )
    assertEquals(out.status, 200)
    assertStringIncludes(await out.text(), `https://${jeff15}.yaks.app/adder/`)
    // Byte for byte, and typed as wasm — a file the door decoded as text
    // would arrive as mojibake and never compile.
    let headers = { cookie: them.cookie }
    let back = await k.at(`${jeff15}.yaks.app`, '/adder/add.wasm', { headers })
    assertEquals(back.status, 200)
    assertEquals(back.headers.get('content-type'), 'application/wasm')
    assertEquals(new Uint8Array(await back.arrayBuffer()), wasm)
    // The worker is the app's inside, here as anywhere: it is deployed, not
    // served (apps.ts manifest).
    assertEquals(
      (await k.at(`${jeff15}.yaks.app`, '/adder/worker.js', { headers }))
        .status,
      404,
    )
  } finally {
    await k.stop()
  }
})

test('a bare index.html is an app, once it is named', async () => {
  let k = await kernel()
  let jeff16 = unique('jeff16')
  try {
    let them = await seed(k, [{ slug: jeff16, apps: [] }])
    let page = () =>
      new File(['<h1>Hello</h1>'], 'index.html', { type: 'text/html' })
    // Unnamed, the file says nothing about what to call the app, so the door
    // asks rather than guessing `index`.
    let asked = await drops(k, `${jeff16}.yaks.app`, page(), '', them.cookie)
    assertEquals(asked.status, 400)
    assertStringIncludes(await asked.text(), 'needs a name typed')

    let out = await drops(
      k,
      `${jeff16}.yaks.app`,
      page(),
      'greeting',
      them.cookie,
    )
    assertEquals(out.status, 200)
    assertStringIncludes(
      await out.text(),
      `https://${jeff16}.yaks.app/greeting/`,
    )
    let live = await k.at(`${jeff16}.yaks.app`, '/greeting/', {
      headers: { cookie: them.cookie },
    })
    assertEquals(live.status, 200)
    assertStringIncludes(await live.text(), 'Hello')
  } finally {
    await k.stop()
  }
})

test('what the door will not take, it says in a sentence', async () => {
  let k = await kernel()
  let jeff17 = unique('jeff17')
  try {
    let them = await seed(k, [{ slug: jeff17, apps: [] }])
    // A path that would land outside the app.
    let escaping = await drops(
      k,
      `${jeff17}.yaks.app`,
      await zip('bad.zip', [
        { path: 'index.html', content: 'page' },
        { path: '../secrets.txt', content: 'no' },
      ]),
      'bad',
      them.cookie,
    )
    assertEquals(escaping.status, 400)
    assertStringIncludes(await escaping.text(), 'points outside')

    // The app was not made: a refusal leaves the space exactly as it was.
    assertEquals((await k.at(`${jeff17}.yaks.app`, '/bad/')).status, 404)

    // Nobody, and somebody who is nobody here: the first is sent to sign in,
    // the second is told whose space it is.
    let cold = await drops(
      k,
      `${jeff17}.yaks.app`,
      await zip('mine.zip', [{ path: 'index.html', content: 'page' }]),
      'mine',
    )
    assertEquals(cold.status, 401)
    assertStringIncludes(await cold.text(), 'Sign in')
    let ann = await signIn(k, `ann-${crypto.randomUUID().slice(0, 8)}@yaks.app`)
    let guest = await drops(
      k,
      `${jeff17}.yaks.app`,
      await zip('mine.zip', [{ path: 'index.html', content: 'page' }]),
      'mine',
      ann.cookie,
    )
    assertEquals(guest.status, 403)
    assertStringIncludes(await guest.text(), 'not yours to deploy')
    assertEquals((await k.at(`${jeff17}.yaks.app`, '/mine/')).status, 404)
  } finally {
    await k.stop()
  }
})

// The app library leads to the New app page, where uploading lives alongside
// building. A stranger must not be offered a form that will only refuse them.
// The page is the dashboard's, at the apex, and its form posts to the space's
// own door, which takes it from there and from nowhere else but the space.
test("the drop zone is on the owner's New app page", async () => {
  let k = await kernel()
  let jeff18 = unique('jeff18')
  try {
    let them = await seed(k, [{ slug: jeff18, apps: ['recipes'] }])
    let path = managePath('new', jeff18)
    let library = await k.at('yaks.app', managePath('apps', jeff18), {
      headers: { cookie: them.cookie },
    })
    assertStringIncludes(await library.text(), `href="${path}"`)
    let mine = await (await k.at('yaks.app', path, {
      headers: { cookie: them.cookie },
    })).text()
    assertStringIncludes(mine, `action="https://${jeff18}.yaks.app/deploy"`)
    assertStringIncludes(mine, 'type="file"')
    let file = new File(['<h1>Hi</h1>'], 'index.html', { type: 'text/html' })
    let sent = await drops(
      k,
      `${jeff18}.yaks.app`,
      file,
      'greeting',
      them.cookie,
      'https://yaks.app',
    )
    assertEquals(sent.status, 200)
    await sent.body?.cancel()
    let forged = await drops(
      k,
      `${jeff18}.yaks.app`,
      file,
      'greeting',
      them.cookie,
      'https://evil.yaks.app',
    )
    assertEquals(forged.status, 403)
    await forged.body?.cancel()
    let cold = await (await k.at(`${jeff18}.yaks.app`, '/')).text()
    assert(!cold.includes('/deploy'), cold)
    let shut = await k.at('yaks.app', path, { redirect: 'manual' })
    assertEquals(shut.status, 303)
    assertStringIncludes(
      shut.headers.get('location') ?? '',
      '/login?return=',
    )
    await shut.body?.cancel()
  } finally {
    await k.stop()
  }
})

// A drop is read as it arrives, below the door (T-124990): each file is pinned
// at its content address as it comes out, so one many times what the Worker
// holds at once still lands, and the first file goes out while most of the zip
// has yet to arrive. Here the zip carries five times what is held at once;
// that no more than that waits on puts is tools_test.ts's. The form is the one
// a browser sends, written out.
let held = 256
let files = Array.from({ length: 5 }, (_, i) => ({
  path: `site/${i}.bin`,
  content: crypto.getRandomValues(new Uint8Array(held)),
}))
let said = (name: string, file = '') =>
  `--b\r\ncontent-disposition: form-data; name="${name}"${file}\r\n\r\n`
let body = new Uint8Array(
  await new Blob([
    said('file', '; filename="site.zip"'),
    await zipped(files),
    `\r\n${said('slug')}site\r\n--b--\r\n`,
  ]).arrayBuffer(),
)

// The stream and destination are this case's input, not its decoding work.
let streamedDrop = (() => {
  let read = 0
  let req = new Request('https://jeff.yaks.app/deploy', {
    method: 'POST',
    headers: { 'content-type': 'multipart/form-data; boundary=b' },
    body: new ReadableStream({
      pull: (c) => {
        if (read >= body.length) return c.close()
        c.enqueue(body.slice(read, read += held))
      },
    }, { highWaterMark: 0 }),
  })
  let stored = new Map<string, Uint8Array>()
  let first = -1
  let put = (key: string, bytes: Uint8Array) => {
    if (first < 0) first = read
    stored.set(key, bytes)
    return Promise.resolve()
  }
  return { req, stored, put, first: () => first }
})()
let expectedDrop = files.map((f) => [f.path.slice('site/'.length), f.content])

test('a drop many times what is held at once lands file by file', async () => {
  let { req, stored, put } = streamedDrop
  let got = await received(
    req,
    { ...bucketObjects(memoryBucket().bucket), put },
    Infinity,
    held,
  )
  assertEquals(got.asked, 'site')
  assertEquals(
    got.files.map((f) => [f.path, stored.get(addressed(f.sha ?? ''))]),
    expectedDrop,
  )
  let first = streamedDrop.first()
  assert(first < body.length / 2, `the first put waited for ${first} bytes`)
})

test('a failed upload release keeps the draft diagnostics for its Operator', async () => {
  let k = await kernel()
  try {
    let slug = unique('upload'), app = 'notes'
    let { cookie, person } = await seed(k, [{ slug, apps: [app] }])
    let out = await drops(
      k,
      `${slug}.yaks.app`,
      await zip('notes.zip', [
        {
          path: 'index.html',
          content: '<script src="./lost-module.js"></script>',
        },
      ]),
      app,
      cookie,
    )
    let page = await out.text()
    assertEquals(out.status, 400)
    assert(!page.includes('lost-module.js'), page)
    let row = (await k.dir.app((await k.dir.space(slug))!, app))!
    let [draft] = await k.dir.drafts(row)
    assertEquals(draft.by, person)
    let reports = k.reported.filter((r) =>
      (r.during as { app?: string })?.app == row.eid
    )
    assertEquals(reports.length, 1)
    let tags = (reports[0].error as { tags: Record<string, string> }).tags
    assertEquals(tags.request, 'release draft ' + draft.eid)
    assertEquals(tags.user_id, person)
    assertStringIncludes(JSON.stringify(reports[0]), 'lost-module.js')
    assert(!page.includes(draft.eid))
  } finally {
    await k.stop()
  }
})

test('a test failure after upload reaches the Operator on behalf of the uploader', async () => {
  let k = await fresh(testing().bindings)
  try {
    let slug = unique('upload')
    let { cookie, person } = await seed(k, [{ slug, apps: [] }])
    let out = await drops(
      k,
      `${slug}.yaks.app`,
      await zip('notes.zip', [
        { path: 'index.html', content: '<p>Notes</p>' },
        {
          path: 'notes_test.ts',
          content: "test('save', () => { throw Error('failed to save') })",
        },
      ]),
      'notes',
      cookie,
    )
    let page = await out.text()
    assertEquals(out.status, 200, page)
    assert(!page.includes('failed to save'), page)
    let reports = k.reported.filter((row) => row.exception)
    assertEquals(reports.length, 1)
    let tags = (reports[0].error as { tags: Record<string, string> }).tags
    assertEquals(tags.request, 'app_deploy tests')
    assertEquals(tags.user_id, person)
    assertStringIncludes(JSON.stringify(reports[0].exception), 'failed to save')
  } finally {
    await k.stop()
  }
})
