---
doc:
  title: Sandbox
guide:
  slug: sandbox
  asks:
    - say: 'Compile the spreadsheet converter in an isolated build environment and copy its output to the app draft.'
      needs: ['tool:sandbox_shell', 'tool:sandbox_ship']
  brief: the sandbox, a private Linux container for running commands and keeping files
  description: >-
    The sandbox: a private Linux container in the space where an agent runs
    commands and keeps files while it works, through sandbox_write,
    sandbox_shell, sandbox_wait, sandbox_stop, sandbox_read and
    sandbox_ship. Its uses (native tools, Python libraries, compiling to
    WebAssembly, building a site), the installed document tools and toolchains, installing more,
    how long its files last, copying files into an app with sandbox_ship, its network,
    how many may be awake and the monthly compute time, and the yak CLI and
    $YAKS_TOKEN it is signed in with.
---

# Sandbox

The **sandbox** is a private Linux container in the space where an agent runs
commands and keeps files while it works. `sandbox_write` puts a file in,
`sandbox_shell` runs a command, `sandbox_read` reads a file out, and
`sandbox_ship` copies files into an app. The directory connectors do not expose
`sandbox_shell` or `sandbox_exec`.

## Uses

Use `code_mode` for JavaScript, TypeScript, HTTP requests, app draft files and
browser scripts. See
[JavaScript and TypeScript Scripts](https://yaks.app/docs/code#javascript-and-typescript-scripts).

- Run native tools or Python libraries over an attachment. Use `sandbox_write`
  with the attachment's id to copy its bytes to the sandbox.
- Install packages or clone a repository.
- Compile code a browser can't run as written, such as a chess engine, an image
  codec or a solver, to WebAssembly.
- Build a site with Vite, Astro, Eleventy or SvelteKit, and ship its output.

## Installed tools

Preinstalled:

    Rust 1.98.1      with wasm32-unknown-unknown, wasm-bindgen 0.2.128,
                     wasm-opt 132
    Python 3.13.15   with pip, pypdf, pdfplumber, python-docx, openpyxl,
                     python-pptx, pandas and Pillow
    pandoc           document format conversion
    poppler-utils    pdftotext, pdftoppm, pdfinfo and other PDF utilities
    LibreOffice      Writer, Calc and Impress, run with --headless
    Go 1.27.1        GOOS=js GOARCH=wasm, and lib/wasm/wasm_exec.js beside it
    Zig 0.16.0       and with it C and C++: `zig cc`, `zig c++`
    Deno 2.9.8       plus the Node and Bun the base image ships
    pnpm 12.16.1     beside npm
    Playwright 1.65.1 with headless Chromium

`zig cc -target wasm32-freestanding -nostdlib -Wl,--no-entry` is the shortest
way from C to a WebAssembly module a browser instantiates with no glue code; the
`wasm32-wasi` target produces one that runs under a WASI shim. C++ takes the
same flags, with `-fno-exceptions`.

Commands run as root, so `apt-get install -y <package>`, `cargo`, `pip`, `npm`
and `go get` all work. Files and installed tools are restored when the sandbox
wakes.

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

## Document files

`sandbox_write` with `attachment` and a path copies an attachment's original
bytes into the sandbox. For a file in an app's uploads, add `app` and pass the
upload's `blob` or `attachment` id. Run a script with `sandbox_shell` to read or
change the file:

| File                                   | Installed tools                                                                                                        |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| PDF                                    | pypdf for pages, merging and writing; pdfplumber for text and tables; pdftotext for text; pdftoppm for rendering pages |
| Word (.docx)                           | python-docx for reading, editing and writing documents                                                                 |
| Excel (.xlsx)                          | openpyxl for reading, editing and writing workbooks; pandas for tabular data                                           |
| PowerPoint (.pptx)                     | python-pptx for reading, editing and writing presentations                                                             |
| CSV                                    | Python's csv module and pandas                                                                                         |
| Images                                 | Pillow for reading, resizing, compositing and writing images                                                           |
| Markdown, HTML and document conversion | pandoc, including DOCX input and output                                                                                |
| Office rendering and conversion        | LibreOffice Writer, Calc and Impress with --headless, including PDF output                                             |

For example, after copying a PDF to `/workspace/input.pdf` and a workbook to
`/workspace/input.xlsx`, this Python script reads both and writes a DOCX:

```python
from pypdf import PdfReader
from openpyxl import load_workbook
from docx import Document

document = Document()
for page in PdfReader('/workspace/input.pdf').pages:
    document.add_paragraph(page.extract_text() or '')
workbook = load_workbook('/workspace/input.xlsx', read_only=True, data_only=True)
for row in workbook.active.iter_rows(values_only=True):
    document.add_paragraph(' | '.join('' if value is None else str(value) for value in row))
workbook.close()
document.save('/workspace/output.docx')
```

PDF text extraction needs a text layer; scanned pages need OCR. openpyxl reads
cached formula results with `data_only=True`; it does not calculate formulas.
`sandbox_read` returns text, so inspect binary output through a command or keep
it in an app with `sandbox_ship`.

To render an office file as PDF, use
`libreoffice --headless --convert-to pdf --outdir /workspace/rendered /workspace/output.docx`.
Fonts and layout can differ from the application that created the original.

## Files

A sandbox sleeps after one minute of inactivity once its processes have
finished. Before shutdown, the platform retains a snapshot of its changed files
and restores them when the sandbox wakes. Files in `/tmp` and package managers'
download caches (apt, npm, pip, Deno, Go and Cargo) are left out and refill when
needed, so keep work in `/workspace`. A snapshot usually sends only the files
that changed since the last one, each of them whole. The more a sandbox holds,
the longer waking takes. The latest snapshot does not expire. The one before it
is kept too, and a new snapshot deletes any older. Processes stop at shutdown.

A sandbox tool waits up to 40 seconds for its answer. When one reports that its
call is still in progress, call `result_wait` with the `result_handle` it gave,
at once: it waits for the answer the same way. When the platform's containers
are all busy, a new sandbox waits for a slot before running the command. If they
stay busy, try the same call again shortly. When `sandbox_shell` returns a
process ID for a running command, use `sandbox_wait` or `sandbox_stop` with that
ID.

`sandbox_ship` copies files into an app independently, so the app serves them
without waking the sandbox.

## Copying files into an app with `sandbox_ship`

Ship code and interface assets into the draft. Put photos, PDFs, archives and
other source data into
[uploads at `./api/blob`](./files.md#http-endpoints-for-uploads-apiblob). Store
structured records as app rows and save blob eids for their original files.

`sandbox_ship` keeps a folder's structure. Name a file, a folder or a glob in
the sandbox. A folder copies every file inside it, so a site built into `dist/`
lands where its pages expect its files:

    sandbox_ship(app, paths: ['dist'])
      dist/index.html        → index.html
      dist/about/index.html  → about/index.html
      dist/_astro/app.js     → _astro/app.js

A file, or each file a glob matched, is copied under its own name, relative to
the folder its matches share, so `pkg/*.wasm` lands beside `index.html` and
`dist/*` lands the same way `dist` does. `into: 'dist'` puts everything shipped
under that folder of the app instead of its root. Two different files that would
land on the same path are refused. `replace: true`, with `into`, makes that
folder contain exactly what this call ships: each file an earlier call left
there is deleted, and kept in its history like any other delete.

Files over 32 MiB go to the app's blob storage. The result names each file and
its `/api/blob` URL, which is available without `app_deploy`. `replace` applies
to the draft's files.

## Network

The sandbox has full internet access. `git clone` from GitHub, a scaffolder that
downloads its template (`npm create astro`), any registry and any API all work.

To run a command each time an app's data changes, use a
[shell job](https://yaks.app/docs/code#shell-jobs). It runs in a container of
the app's own, with the same installed tools and the same open network, and is
not signed in as you.

## Limits

Your sandbox is private to you in each space, and a space can have one sandbox
awake at a time on the free plan, two on the Plus plan and three on the Pro
plan. The monthly compute time (the sandbox's, and compiling TypeScript and npm
packages at `app_deploy`) is 1 hour for each free space, 10 hours for each space
on the Plus plan and 50 hours on the Pro plan.

## Sandboxes for a linked machine

On the Plus and Pro plans, a machine linked to the space
([Backend Code](https://yaks.app/docs/code.md)) can run its own agents' work in
the space's sandboxes. `yak machine link <space>` keeps the link's token in the
machine's vault as `YAK_LINK`; name the provider in its `yak.json`:

    "sandboxes": {
      "defaultProvider": "space",
      "providers": {
        "space": {
          "use": "@yaks/sandbox/space",
          "with": { "link": { "secret": "YAK_LINK" } }
        }
      }
    }

By default, the machine can have two awake at a time on the Plus plan and three
on the Pro plan, in addition to sandboxes for members. A platform administrator
can override the monthly compute allowance and set the linked machine’s
concurrency, command timeout and instance size for a space. The instance size
applies to new sandboxes; existing sandboxes keep their files and instance size.
All the time they are awake, a command still running included, counts toward the
space's monthly compute time. Machines on yaks.app share a limited number of
sandboxes, so a request can be told to try again shortly. They start with no
`$YAKS_TOKEN`, and a disposed one keeps its files until it is restored.

Each command's environment has a sentinel for every connection the machine is
given, under the connection's binding. In a sandbox of the larger instance size
(`standard-4`), a request to `github.com` with a sentinel in its `Authorization`
header, Basic auth included, goes out with the key in its place, so `git push`
works without the sandbox holding the key. A sentinel in the address is answered
403, and one in the body is sent unchanged. Other hosts receive the sentinel
itself, which is useless to them.

## The `yak` CLI and `$YAKS_TOKEN`

The sandbox is signed in as you. Two variables are set in every command's
environment, and the `yak` CLI is installed:

    YAKS_TOKEN   a placeholder for a grant — you, narrowed to this space
    YAKS_HOST    https://yaks.app

So a script in the sandbox can call the same tools your agent has, as you:

    yak app_list
    yak graph query '.recipe'
    yak apply @rows.ndjson

`yak <tool>` runs any tool this connector lists (it reads the list at run time,
so it always matches the connector), and `yak apply` streams a file of NDJSON
bundles into the graph 50 at a time. `curl` reaches the same MCP endpoint if you
prefer to write the JSON-RPC yourself:

    curl -sS "$YAKS_HOST/mcp" \
      -H "authorization: Bearer $YAKS_TOKEN" \
      -H 'content-type: application/json' \
      -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":
           {"name":"app_list","arguments":{}}}'

The container never holds the grant itself. `$YAKS_TOKEN` is a placeholder, and
yaks.app replaces it with the grant in an outgoing request's `Authorization`
header, only on the connector (`https://yaks.app/mcp`) and on a git clone, fetch
or push at your space's own address (`<space>.yaks.app`). Sent anywhere else,
including an app's pages, its `./api/` routes and its uploads, it stays a
placeholder, so a private upload's `url` answers 401. To check one, compare the
`sha256` the upload answered with your file's, and open the `url` in the
`app_preview` browser, which is signed in.

The grant is minted when the container wakes and **expires with the container**:
it is revoked as soon as the sandbox is destroyed, and it expires on its own
soon after the sandbox would have gone to sleep. It never has more permission
than you: it carries no permission of its own, only your membership, and only in
this space.

Deploying a site built in the sandbox, with Vite, Astro, Eleventy or SvelteKit,
is in Backend Code: <https://yaks.app/docs/code.md>.

---

The full guide: <https://yaks.app/docs.md>
