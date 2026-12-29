import { equal, match, test } from '@yaks/testing'
import puppeteer from '@cloudflare/puppeteer'

// A browser binding whose DevTools socket never answers.
let silent = {
  fetch: (url: string) =>
    Promise.resolve(
      url.includes('/browser/')
        ? {
          webSocket: {
            accept() {},
            addEventListener() {},
            send() {},
            close() {},
          },
        }
        : new Response(JSON.stringify({ sessionId: 's' })),
    ),
}

test("launch's protocolTimeout bounds each DevTools command", async () => {
  // Unpatched, launch drops the option and a command waits 180 seconds.
  let timer: ReturnType<typeof setTimeout> | undefined
  let late = new Promise<string>((done) =>
    timer = setTimeout(() => done('waited past 2 s'), 2_000)
  )
  let failed = puppeteer.launch(silent as never, { protocolTimeout: 50 })
    .then(() => 'connected', (error) => String(error))
  match(await Promise.race([failed, late]), /Browser\.getVersion timed out/)
  clearTimeout(timer)
})

test("launch's lab asks Cloudflare for the browser that draws WebGL", async () => {
  let asked: (string | null)[] = []
  let binding = {
    fetch: (url: string) => {
      asked.push(new URL(url).searchParams.get('lab'))
      return Promise.resolve(new Response('none', { status: 400 }))
    },
  }
  for (let options of [{ lab: true }, {}]) {
    await puppeteer.launch(binding as never, options).catch(() => {})
  }
  equal(asked, ['true', null])
})
