import { match, test } from '@yaks/testing'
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
