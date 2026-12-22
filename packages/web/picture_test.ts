import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { BUILD_HEADER, FRESH_URL, LEARN, picture } from './picture.ts'

// The bootstrap of a picture (or a shell), run over a window that answers
// its fetch with `answer`: what it wrote over the picture, what it told the
// tracker, what it told its worker, and whether it loaded again. `later`
// runs every timer it set.
let opened = (
  answer: () => Promise<Response>,
  o: {
    shell?: boolean
    live?: boolean
    offline?: boolean
    file?: Response
    transition?: boolean
    loading?: boolean
  } = {},
) => {
  let html = picture(
    '<!doctype html><html><head></head><body><p>kept</p></body></html>',
    1,
    { door: '/api/report', shell: o.shell, live: o.live },
  )
  let boot = /<script>([\s\S]*?)<\/script>/.exec(html)![1]
  let said = {
    written: '',
    told: [] as string[],
    network: [] as string[],
    worker: [] as unknown[],
    modes: [] as (RequestMode | undefined)[],
    held: [] as string[],
  }
  let reloads = 0
  let redirects: string[] = []
  let timers: (() => void)[] = []
  let retry = { type: '', textContent: '', style: {}, onclick: () => {} }
  let status = {
    textContent: '',
    replaceChildren: (words: string) => void (status.textContent = words),
  }
  let document = {
    documentElement: {
      hasAttribute: (a: string) => a == 'data-kept-shell' && !!o.shell,
      getAttribute: () => '1',
    },
    readyState: o.loading ? 'loading' : 'interactive',
    visibilityState: 'visible',
    createElement: () => retry,
    querySelector: () => status,
    open: () => {},
    write: (h: string) => void (said.written += h),
    close: () => {},
    images: [],
    addEventListener: (_: string, on: () => void) => queueMicrotask(on),
    fonts: { ready: Promise.resolve() },
    // A view transition: what was written when its change was done, and
    // its fades finished.
    startViewTransition: o.transition
      ? (change: () => Promise<void>) => {
        let done = change().then(() => said.held.push(said.written))
        return { ready: done }
      }
      : undefined,
    getAnimations: () => [
      {
        effect: { pseudoElement: '::view-transition-old(root)' },
        finish: () => said.held.push('faded'),
      },
      { effect: {}, finish: () => said.held.push('a page’s own') },
    ],
  }
  let navigator = {
    onLine: !o.offline,
    sendBeacon: (_: string, b: Blob) => {
      void b.text().then((t) => said.told.push(JSON.parse(t).message))
      return true
    },
    serviceWorker: {
      controller: {
        postMessage: (m: { network?: string }, ports?: MessagePort[]) => {
          if (m.network == null) return void said.worker.push(m)
          said.network.push(m.network)
          ports![0].postMessage(true)
        },
      },
    },
  }
  let location = {
    href: 'https://yaks.app/manage/chat',
    origin: 'https://yaks.app',
    pathname: '/manage/chat',
    search: '',
    reload: () => void reloads++,
    replace: (to: string) => void redirects.push(to),
  }
  let fetch = (at: string, init?: RequestInit) => {
    if (at != location.href) return Promise.resolve(o.file ?? new Response(''))
    said.modes.push(init?.mode)
    return answer()
  }
  new Function(
    'document',
    'navigator',
    'location',
    'fetch',
    'setTimeout',
    'clearTimeout',
    'history',
    boot,
  )(
    document,
    navigator,
    location,
    fetch,
    (f: () => void) => timers.push(f),
    () => {},
    { replaceState: () => {} },
  )
  let settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((on) => setTimeout(on, 0))
  }
  return {
    said,
    document,
    status,
    retry,
    reloads: () => reloads,
    redirects,
    settle,
    later: async () => {
      for (let f of timers.splice(0)) f()
      await settle()
    },
  }
}

test('a picture stays on screen until the page written over it is drawn, then gives way at once', async () => {
  let o = opened(html('<p>now</p>'), { transition: true })
  await o.settle()
  assertEquals(o.said.held, ['<p>now</p>', 'faded'])
})

// What a picture told the tracker and its worker, and wrote.
let told = ({ said }: ReturnType<typeof opened>) => ({
  written: said.written,
  told: said.told,
  network: said.network,
})

let html = (body: string, status = 200) => () =>
  Promise.resolve(
    new Response(body, {
      status,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    }),
  )

test('a picture is written over by its page as it is now, and loads nothing again', async () => {
  let o = opened(html('<p>now</p>'))
  await o.settle()
  await o.later()
  assertEquals([o.said.written, o.reloads(), o.said.told], [
    '<p>now</p>',
    0,
    [],
  ])
})

test('a picture asks for its page past a stopped worker, wakes it, and tells it the build', async () => {
  let o = opened(() =>
    Promise.resolve(
      new Response('<p>now</p>', {
        headers: { 'content-type': 'text/html', [BUILD_HEADER]: 'v2' },
      }),
    )
  )
  await o.settle()
  assertEquals([o.said.modes, o.said.worker, o.said.written], [
    ['same-origin'],
    [{}, { [LEARN]: 'v2' }],
    '<p>now</p>',
  ])
})

test('a picture whose page answers as no page tells why and loads once from the network', async () => {
  let o = opened(html('down', 503))
  await o.settle()
  assertEquals(told(o), {
    written: '',
    told: ['A kept picture fell back to the network: answered 503'],
    network: ['https://yaks.app/manage/chat'],
  })
  assertEquals(o.reloads(), 1)
})

test('a live shell sends an access refusal to the browser without reporting a failure', async () => {
  let o = opened(html('gone', 404), { live: true, shell: true })
  await o.settle()
  assertEquals([o.said.written, o.said.told, o.reloads()], ['', [], 1])
})

test('a live shell gives a JSON response back to a normal navigation', async () => {
  let o = opened(() => Promise.resolve(Response.json({ cost: 2 })), {
    live: true,
    shell: true,
  })
  await o.settle()
  assertEquals([o.said.written, o.said.told, o.reloads()], ['', [], 1])
})

test('a live shell follows a sign-in redirect as a browser navigation', async () => {
  let login = 'https://yaks.app/login?return=%2Fmanage%2Fchat'
  let o = opened(
    () =>
      Promise.resolve(
        new Response('<p>Sign in</p>', {
          headers: { 'content-type': 'text/html', [FRESH_URL]: login },
        }),
      ),
    { live: true, shell: true },
  )
  await o.settle()
  assertEquals([o.said.written, o.said.told, o.redirects], ['', [], [login]])
})

test('a missing fresh stylesheet keeps the picture until the fallback navigation', async () => {
  let o = opened(
    html(
      '<head><link rel="stylesheet" href="/_yak/release.css"></head><body>new</body>',
    ),
    { file: new Response('gone', { status: 404 }) },
  )
  await o.settle()
  assertEquals(told(o), {
    written: '',
    told: [
      'A kept picture fell back to the network: threw A file the page needs answered 404 at /_yak/release.css',
    ],
    network: ['https://yaks.app/manage/chat'],
  })
  assertEquals(o.reloads(), 1)
})

test('a picture keeps waiting for a slow answer and replaces itself when it comes', async () => {
  let response = Promise.withResolvers<Response>()
  let o = opened(() => response.promise)
  await o.later()
  assertEquals(o.status.textContent, 'This is taking longer than usual. ')
  assertEquals(o.reloads(), 0)
  response.resolve(await html('<p>at last</p>')())
  await o.settle()
  assertEquals(o.said.written, '<p>at last</p>')
  assertEquals(o.said.told, [])
})

test('the reload button on a stalled picture asks the network once', async () => {
  let o = opened(() => new Promise(() => {}))
  await o.later()
  o.retry.onclick()
  o.retry.onclick()
  await o.settle()
  assertEquals(o.said.network, ['https://yaks.app/manage/chat'])
  assertEquals(o.reloads(), 1)
})

test('offline, a picture stays and says when it was taken, and a shell, with nothing of its own, loads again', async () => {
  let gone = () => Promise.reject(new TypeError('Load failed'))
  let kept = opened(gone, { offline: true })
  await kept.settle()
  await kept.later()
  assertEquals(kept.reloads(), 0)
  assertEquals(kept.status.textContent.startsWith('Offline.'), true)
  let shell = opened(gone, { shell: true, offline: true })
  await shell.settle()
  assertEquals([shell.said.told, shell.reloads()], [[], 1])
})

// A body that breaks off as it is read, as a phone's dropped connection does.
let dropped = () =>
  new Response(
    new ReadableStream({ pull: (c) => c.error(new TypeError('Load failed')) }),
    { headers: { 'content-type': 'text/html' } },
  )

test('a request that gets no answer loads the page from the network once, and is no failure', async () => {
  let page = '<head><link rel="stylesheet" href="/_yak/release.css"></head>'
  for (
    let [why, answer, file] of [
      ['request', () => Promise.reject(new TypeError('Load failed'))],
      ['body', () => Promise.resolve(dropped())],
      ['file', html(page), dropped()],
    ] as const
  ) {
    let o = opened(answer, { file })
    await o.settle()
    assertEquals([why, o.said.written, o.said.told, o.reloads()], [
      why,
      '',
      [],
      1,
    ])
  }
})

test('a written page that is still parsing loads again only after eight seen seconds', async () => {
  let o = opened(html('<p>now</p>'), { loading: true })
  await o.settle()
  o.document.visibilityState = 'hidden'
  await o.later()
  o.document.visibilityState = 'visible'
  await o.later()
  assertEquals([o.said.told, o.reloads()], [[], 0])
  await o.later()
  assertEquals([o.said.told, o.reloads()], [
    ['A kept picture fell back to the network: written page still loading after 8000 ms'],
    1,
  ])
})
