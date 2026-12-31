## Browser checks

Run platform tests against fixture apps with made-up data and dedicated test
accounts. Platform maintainers use the `checks` space and invite test accounts
there for the roles they need. Investigate reports about a live app through the
platform admin's read-only view where available.

When working on an app, use `app_preview` with that app's draft before
releasing. Its `steps` argument can tap controls and fill fields. A draft
preview writes to its own branch of app data. Steps on a release act on that
release's data, and external services can receive requests from either version.

Draft previews run in an opaque origin. The browser denies direct IndexedDB
access, so `@yaks/client` keeps local rows, its query cache and files waiting to
upload in memory for the life of the page. Use the app's preview store for data
that must survive a reload. Web Workers start as they do on the released app,
except that a worker's `location` is a `data:` address (`blob:` for a classic
worker): resolve a module worker's files against `import.meta.url`.

For a scripted check, use `code_mode`'s `browser`, a headless Chrome on
Cloudflare that puppeteer drives (see
[JavaScript and TypeScript Scripts](https://yaks.app/docs/code#javascript-and-typescript-scripts)).
Open the draft address from `app_preview({app, screenshot: false})`, or a test
account's invitation to a fixture app in a fresh page.

For a page that draws WebGL, such as a 3D scene, launch it with
`browser.launch({ lab: true })`, which draws on the CPU. The sandbox's
Playwright can draw software WebGL too. In Node, load the preinstalled package
with `require('playwright')` from CommonJS or
`import { chromium } from 'playwright'` from an ES module:

```js ignore
const { chromium } = require('playwright')
async function check(url) {
  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  })
  try {
    const page = await browser.newPage()
    await page.goto(url)
    console.log(await page.title())
  } finally {
    await browser.close()
  }
}
check(process.argv[2]).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
```
