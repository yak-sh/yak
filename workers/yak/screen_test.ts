import { listen } from '../../packages/platform/release-browser.js'
import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { handler } from './kernel.ts'
import { ADA, ADA_OWNS, as, SECRET, seeded } from './serving-data-probe.ts'
import { platform } from './directory-rows-probe.ts'
import { operators } from './operator-service-probe.ts'
import { lifecycleStores } from './app-lifecycle-probe.ts'
import { type Ctx, TOOLS } from './tools.ts'
import { LIFE } from '@yaks/platform/signin'
import { code, LENGTH, LETTERS, shown, typed } from '@yaks/platform/screen-pair'
import { screens, standing } from './screen.ts'

let runtime = platform(SECRET, { BUILDER: operators })
let { env } = { ...runtime, ...lifecycleStores(runtime.env) }
let { dir } = await seeded(env, 'private', runtime.dir)
let BEA = 'b0000000-0000-4000-8000-0000000000be'
await dir.apply({ entities: [{ entity: { eid: BEA }, person: {} }] }, ADA_OWNS)
let ctx: Ctx = { env, dir, person: ADA }
let run = (name: string, args: Record<string, unknown>) =>
  TOOLS.find((t) => t.name == name)!.run(ctx, args)
let draft = (app: string, body: string) =>
  run('app_files', {
    app,
    files: [{
      path: 'index.html',
      content: `<html><head></head><body>${body}</body></html>`,
    }],
  })
await run('app_new', { slug: 'garden', title: 'Garden', access: 'private' })
await run('app_new', { slug: 'chores', title: 'Chores', access: 'private' })

let ada = await as(ADA)
let bea = await as(BEA)

let at = (path: string, init: RequestInit & { cookie?: string } = {}) =>
  handler.fetch(
    new Request(new URL(path, 'https://yaks.app'), {
      redirect: 'manual',
      ...init,
      headers: init.cookie ? { cookie: init.cookie } : {},
    }),
    env,
  )
let form = (path: string, cookie: string, fields: Record<string, string>) =>
  handler.fetch(
    new Request(new URL(path, 'https://yaks.app'), {
      method: 'POST',
      redirect: 'manual',
      headers: {
        cookie,
        origin: 'https://yaks.app',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(fields),
    }),
    env,
  )
let doc = async (res: Response) => parseHTML(await res.text()).document

// A TV as a browser is one: it opens yaks.app/tv, keeps each cookie it is
// given, and asks after it.
let tv = async () => {
  let cookie = ''
  let get = async (path: string) => {
    let res = await at(path, { cookie })
    let set = res.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    return res
  }
  let res = await get('/tv')
  equal(res.status, 200)
  let page = await doc(res)
  return {
    code: page.querySelector('.Tv_Code')!.textContent!,
    page,
    now: async () => await (await get('/tv/now')).json(),
    open: () => get('/tv'),
  }
}

test("a code is eight of RFC 8628's letters, typed any way a person types it", () => {
  let c = code()
  equal(c.length, LENGTH)
  ok([...c].every((l) => LETTERS.includes(l)))
  equal(typed(shown(c).toLowerCase()), c)
  equal(typed(` ${c.slice(0, 4)} ${c.slice(4)} `), c)
  equal(typed('BCDF-GHJ'), null)
  equal(typed('ABCD-EFGH'), null)
})

test('a TV shows a code, the same one until it runs out, and writes nothing to show it', async () => {
  let before = (await dir.read('.screen')).length
  let one = await tv()
  ok(/^[A-Z]{4}-[A-Z]{4}$/.test(one.code), one.code)
  let pair = one.page.querySelector('.Tv_Qr')!.getAttribute('href')!
  equal(pair, 'https://yaks.app/tv/pair')
  ok(one.page.querySelector('.Tv_Qr svg'))
  let again = await doc(await one.open())
  equal(again.querySelector('.Tv_Code')!.textContent, one.code)
  equal(await one.now(), { paired: false, code: one.code })
  equal((await dir.read('.screen')).length, before)
})

test('a code runs out after ten minutes, and a pairing made before the TV showed it is not its own', async () => {
  let held = { code: code(), at: 1_000_000 }
  let waiting = await standing(dir, SECRET, held, held.at + LIFE - 1)
  equal([waiting.paired, waiting.held], [false, held])
  let after = await standing(dir, SECRET, held, held.at + LIFE)
  equal(after.paired, false)
  ok(after.held.code != held.code)
})

test("opening and submitting a pairing link cannot pair the sender's screen", async () => {
  let sender = await tv()
  let phone = await doc(
    await at(`/tv/pair?code=${sender.code}`, { cookie: ada }),
  )
  let input = phone.querySelector('input[name=code]')!
  equal(input.getAttribute('value'), '')
  let submitted = await form('/tv/pair', ada, {
    code: input.getAttribute('value')!,
  })
  equal(submitted.status, 400)
  equal(await sender.now(), { paired: false, code: sender.code })
})

test('the person types the code on their phone, and the TV shows the draft their agent last wrote, read-only', async () => {
  let screen = await tv()
  // A link can carry another screen's code, but cannot fill the form.
  let out = await at(`/tv/pair?code=${screen.code}`)
  equal(out.status, 302)
  equal(
    out.headers.get('location'),
    `/login?return=${encodeURIComponent(`/tv/pair?code=${screen.code}`)}`,
  )
  let phone = await doc(
    await at(`/tv/pair?code=${screen.code}`, { cookie: ada }),
  )
  equal(
    phone.querySelector('input[name=code]')!.getAttribute('value'),
    '',
  )

  let paired = await form('/tv/pair', ada, { code: screen.code.toLowerCase() })
  equal(paired.status, 303)
  equal(paired.headers.get('location'), '/tv/pair?paired')
  ok((await doc(await at('/tv/pair?paired', { cookie: ada })))
    .querySelector('.Notice')!.textContent!.startsWith('Paired.'))

  await draft('garden', 'Tomatoes by the fence')
  let now = await screen.now()
  equal(now.paired, true)
  equal(now.showing.title, 'Garden')
  let page = await doc(await screen.open())
  let frame = page.querySelector('.Tv_Frame')!
  equal(frame.getAttribute('src'), now.showing.url)
  let shows = await handler.fetch(new Request(now.showing.url), env)
  equal(shows.status, 200)
  ok((await shows.text()).includes('Tomatoes by the fence'))

  // It can write nothing: not the preview's rows, not what a page keeps.
  for (let path of ['api/apply', 'api/storage']) {
    let res = await handler.fetch(
      new Request(new URL(path, now.showing.url), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '[]',
      }),
      env,
    )
    equal(res.status, 403, path)
    await res.body?.cancel()
  }

  // The newest draft moves to another app, and the TV follows.
  await draft('chores', 'Sweep the porch')
  let moved = await screen.now()
  equal(moved.showing.title, 'Chores')
  ok(moved.showing.url != now.showing.url)

  // Unpaired from the phone, the TV is back to a code, and its link is dead.
  let list = await doc(await at('/tv/pair', { cookie: ada }))
  let rows = [...list.querySelectorAll('.Rows_Item')]
  let mine = rows.find((r) =>
    r.querySelector('.Rows_Meta')!.textContent!.startsWith('Paired')
  )!
  let eid = mine.querySelector('input[name=screen]')!.getAttribute('value')!
  equal((await form('/tv/unpair', bea, { screen: eid })).status, 303)
  equal((await screen.now()).paired, true, 'only its person unpairs it')
  equal((await form('/tv/unpair', ada, { screen: eid })).status, 303)
  let back = await screen.now()
  equal(back.paired, false)
  ok(back.code != screen.code)
  let dead = await handler.fetch(new Request(moved.showing.url), env)
  equal(dead.status, 404)
  await dead.body?.cancel()
})

test('a code already paired, or none at all, pairs nothing for anyone else', async () => {
  let screen = await tv()
  equal((await form('/tv/pair', ada, { code: screen.code })).status, 303)
  equal((await form('/tv/pair', ada, { code: screen.code })).status, 303)
  for (let said of [screen.code, 'BCDF-GHJ', 'nonsense']) {
    let res = await form('/tv/pair', bea, { code: said })
    equal(res.status, 400, said)
    ok((await doc(res)).querySelector('.Notice-negative'), said)
  }
  equal((await screen.now()).paired, true)
})

test('a paired TV with no draft to show says so', async () => {
  let screen = await tv()
  equal((await form('/tv/pair', bea, { code: screen.code })).status, 303)
  equal(await screen.now(), { paired: true, showing: null })
  let page = await doc(await screen.open())
  ok(
    page.querySelector('.Empty')!.textContent!.includes(
      'No draft is being built.',
    ),
  )
})

test('a code no TV took up waits on the phone for ten minutes, then goes', async () => {
  let CY = 'c0000000-0000-4000-8000-0000000000c1'
  await dir.apply({ entities: [{ entity: { eid: CY }, person: {} }] }, ADA_OWNS)
  let cy = await as(CY)
  equal((await form('/tv/pair', cy, { code: code() })).status, 303)
  let list = await doc(await at('/tv/pair', { cookie: cy }))
  equal(
    list.querySelector('.Rows_Meta')!.textContent,
    'Waiting for the paired screen to show the draft',
  )
  equal((await screens(dir, CY, Date.now() + LIFE)).length, 0)
  equal((await screens(dir, CY, Date.now())).length, 0)
})

test('the person reads the code out, and their agent pairs the TV with screen_pair', async () => {
  let screen = await tv()
  let said = await run('screen_pair', { code: screen.code.toLowerCase() })
  ok(said.text!.startsWith('Paired.'))
  equal((await screen.now()).paired, true)
  let wrong = await run('screen_pair', { code: 'nonsense' }).catch((e) => e)
  equal(wrong.code, 'missing')
})

// The TV's own script on its page, framing the draft's page with
// public/release.js in it: no network, no browser. `wrote` is a write the
// link's socket tells the framed page of; `said` what the TV shows over it.
let watch = async (tvPage: Document, url: string) => {
  let ears: ((e: { data: unknown; source: unknown }) => void)[] = []
  let timers = new Map<number, () => void>()
  let script = (doc: Document, has: string) =>
    [...doc.querySelectorAll('script')].find((s) =>
      s.textContent!.includes(has) || s.hasAttribute(has)
    )!
  let running = (world: Record<string, unknown>, code: string) => {
    world.globalThis = world
    new Function('world', `with (world) { ${code} }`)(world)
  }
  let inside: Record<string, unknown> = {}
  Object.defineProperty(tvPage.querySelector('iframe')!, 'contentWindow', {
    value: inside,
  })
  running({
    document: tvPage,
    Number,
    Array,
    navigator: {},
    location: { reload: () => {} },
    fetch: () => new Promise(() => {}),
    setTimeout: (
      fn: () => void,
    ) => (timers.set(timers.size + 1, fn), timers.size),
    clearTimeout: (n: number) => timers.delete(n),
    addEventListener: (n: string, fn: (typeof ears)[0]) =>
      n == 'message' && ears.push(fn),
  }, script(tvPage, 'data-tv').textContent!)

  let { document } = parseHTML(
    await (await handler.fetch(new Request(url), env)).text(),
  )
  let tag = script(document, 'data-yak-draft')
  Object.defineProperty(document, 'currentScript', { value: tag })
  Object.defineProperty(document, 'baseURI', { value: url })
  Object.defineProperty(document, 'readyState', { value: 'complete' })
  let socket: Record<string, (e: { data: string }) => void> = {}
  listen(
    Object.assign(inside, {
      document,
      URL,
      JSON,
      Map,
      Number,
      Proxy,
      Reflect,
      Infinity,
      Math,
      String,
      name: '',
      scrollX: 0,
      scrollY: 0,
      location: { href: url, reload: () => {} },
      sessionStorage: { getItem: () => null, setItem: () => {} },
      WebSocket: class {
        addEventListener(n: string, fn: (e: { data: string }) => void) {
          socket[n] = fn
        }
      },
      CustomEvent: class {
        constructor(public type: string, public init: { detail: unknown }) {}
      },
      dispatchEvent: () => true,
      addEventListener: () => {},
      setTimeout: () => {},
      parent: {
        postMessage: (data: unknown) =>
          ears.forEach((fn) => fn({ data, source: inside })),
      },
    }),
    () => () => Promise.resolve(false),
  )
  let line = tvPage.querySelector('.Tv_Said')!
  return {
    wrote: (files: { path: string; sha: string | null }[]) =>
      socket.message({
        data: JSON.stringify({
          draft: {
            app: 'A',
            link: tag.dataset.yakDraft,
            draft: files.length ? 'W' : null,
            files,
            at: 'now',
          },
        }),
      }),
    from: (source: unknown, data: unknown) =>
      ears.forEach((fn) => fn({ data, source })),
    said: () => line.textContent,
    quiet: () => [...timers.values()].at(-1)!(),
  }
}

test('each change the draft takes on a TV is said over it as it lands, then goes quiet', async () => {
  let screen = await tv()
  equal((await form('/tv/pair', ada, { code: screen.code })).status, 303)
  await draft('garden', 'Beans up the trellis')
  let { showing } = await screen.now()
  let page = await doc(await screen.open())
  let shown = await watch(page, showing.url)
  equal(shown.said(), '')

  shown.wrote([{ path: 'index.html', sha: 'a' }])
  equal(shown.said(), 'Wrote index.html')
  shown.wrote([
    { path: 'styles.css', sha: 'b' },
    { path: 'app.js', sha: 'c' },
    { path: 'old.js', sha: null },
  ])
  equal(shown.said(), 'Wrote styles.css and app.js. Removed old.js')
  shown.wrote(['a', 'b', 'c', 'd'].map((n) => ({ path: `${n}.css`, sha: n })))
  equal(shown.said(), 'Wrote 4 files')
  shown.wrote([])
  equal(shown.said(), 'Released Garden')

  // Only the frame it holds speaks to it.
  shown.from({}, { 'yak-draft': { files: [{ path: 'x.html', sha: 'x' }] } })
  equal(shown.said(), 'Released Garden')
  shown.quiet()
  equal(shown.said(), '')
})
