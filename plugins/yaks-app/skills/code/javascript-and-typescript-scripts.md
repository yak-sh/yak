## JavaScript and TypeScript Scripts

Use `code_mode` to run a JavaScript or TypeScript async function body. Use
`return` for the answer and `await` for file, HTTP and tool calls. `code_mode`
is available on the custom connector at `https://yaks.app/mcp`, not on either
directory connector.

```ts ignore
const report = JSON.parse(
  await fs.readFile('/apps/reports/report.json', 'utf8'),
)
const checked: string = new Date().toISOString()
await fs.writeFile('/tmp/checked.txt', checked)
await fs.writeFile(
  '/apps/reports/report.json',
  JSON.stringify({ ...report, checked }),
)
return { checked }
```

- `fs.readFile`, `fs.writeFile`, `fs.readdir` and `fs.unlink` work under `/tmp`
  and `/apps/<app>`. Use `fs.mkdir` under `/tmp`. App directories appear when
  you write a file in them. `readFile(path, 'utf8')` returns text. Omit the
  encoding to read bytes.
- `/tmp` lives in memory for one run. `/apps/<app>` reads and writes the same
  draft as `app_files`, with a 1 MiB limit per file read or write. Set `space`
  for the app mount, or name it in the path as `/apps/<space>/<app>`, which also
  works where the space and app share a name. Where another app has the first
  name, what follows it is a path in that app, unless `app` selects the app the
  full path names. Use `app` and `draft` to select a particular open draft for
  that app. Release edits with `app_deploy`.
- Use `fetch(url, options)` for HTTP requests, with up to 4 MiB per request
  body. To call through a connection, pass the app as `app` and use its
  connection sentinel where the service expects its credential. Egress resolves
  the sentinel for destinations allowed by the connection.
- Use `await browser.launch()` for a headless Chrome on Cloudflare. It returns a
  [puppeteer](https://pptr.dev/api/puppeteer.browser) `Browser`, and every
  browser the script launched closes when the run ends. Browser time spends from
  the space budget, as `app_preview` does.
- Use `await browser.launch({ lab: true })` for a page that draws WebGL, such as
  a 3D game. The ordinary browser answers null for a WebGL context. The lab one
  is experimental and draws on the CPU, so the page starts and draws more slowly
  than on a device with a GPU: use it to check what a scene does, not to time
  its graphics.
- Use `tools.yaks.<tool>(args)` for other platform tools and `results.read(id)`
  for kept results. Call `code_mode` without `script` for declarations.
- A run has up to 30 seconds of CPU, two minutes of elapsed time and 64 tool
  calls. `fs.readFile` calls under `/apps` that start together, as in
  `Promise.all(paths.map((p) => fs.readFile(p, 'utf8')))`, share one call for
  each app, or one for every 4 MiB they read. Every other `fs` call under
  `/apps` counts as one, and so does each read a loop awaits in turn. To write
  or read many files in one call, use `tools.yaks.app_files` with
  `files: [{path, content}, …]` or `paths: [...]`. One call's arguments hold up
  to 64 KiB (65536 bytes) as JSON, so split a larger write across calls. Write
  one larger file with `fs.writeFile`, and copy a file the app already holds
  with `files: [{path, sha}]`, which sends no bytes. The answer includes the
  return value and receipts for the calls the script started. If the connector
  returns a `result_handle` after 40 seconds, pass it to `result_wait` for the
  answer. Script execution spends from the space budget.
- A browser walkthrough that reaches the wall-clock deadline reports its page
  addresses (without preview tokens, queries or fragments), pending browser
  operations, and unfinished requests. Before a wait, call
  `browser.checkpoint('waiting for the picker', { heroId })` to name the step
  and save a JSON value. The report includes recent `console.log(...)` and
  `browser.log(...)` lines. If navigation invalidates a browser operation, the
  error says the page changed; reacquire element handles before continuing.
  Actions are not replayed automatically.
- A space runs 4 scripts at once on the Free plan, 8 on the Plus plan and 16 on
  the Pro plan, shared by its members and their Operator conversations. One
  `app_test` counts as one script, however many test files it runs. A script
  stops counting when its result returns. A refusal lists the runs still going
  and when each started.

A browser script opens any address, including a draft's private address from
`app_preview({app, screenshot: false})`:

```ts ignore
const chrome = await browser.launch()
const page = await chrome.newPage()
await page.setViewport({ width: 390, height: 844 })
await page.goto('https://example.com/')
await page.click('a')
const shot = await page.screenshot({ type: 'png' })
await fs.writeFile('/apps/reports/after-click.png', shot)
return { title: await page.title(), url: page.url() }
```
