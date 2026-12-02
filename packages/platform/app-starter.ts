import { esc } from './escape.ts'
import { type Host, url } from './host.ts'

export let APP_SHELL_CSS = '/_app-shell.css'

let head = (title: string) =>
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${esc(title)}</title>`

/** The editable first page of a newly created app. */
export let appStarter = (title: string, host: Host): string =>
  `${head(title)}
    <link rel="stylesheet" href="${esc(url(host, APP_SHELL_CSS))}">
  </head>
  <body style="margin:0;font:1rem system-ui,sans-serif">
    <div class="AppShell">
      <header class="AppShell_Bar">
        <h1 class="AppShell_Label">${esc(title)}</h1>
        <!-- Add the app's most-used controls here. -->
      </header>
      <main class="AppShell_Main">
        <section data-view="">
          <!-- Start with what the person came here to do. -->
        </section>
      </main>
    </div>
    <script type="module">
      import { router } from './api/client.js'

      // Link to views with <a data-route href="view"> and give each a path.
      router().start(({ path }) => {
        for (let view of document.querySelectorAll('[data-view]')) {
          view.hidden = view.dataset.view !== path
        }
      })
    </script>
  </body>
</html>
`

let kitPage = (title: string): string =>
  `${head(title)}
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
`

let kitModule = `import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { AppShell } from '@yaks/ui'
import { kits, themes } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'

let [{ router }] = await Promise.all([
  import(new URL('api/client.js', document.baseURI).href),
  wear({ kits, theme: themes.linen }),
])
let mount = document.querySelector('#app')!
let root = createRoot(mount)
let app = router({ scroll: () => mount.querySelector('main') })

// Link to views with <a data-route href="view"> and give each a path.
app.start(({ path }: { path: string }) => {
  flushSync(() => root.render(
    <AppShell>
      <AppShell.Bar>
        <AppShell.Label as="h1">{document.title}</AppShell.Label>
        {/* Add the most-used controls from @yaks/ui here. */}
      </AppShell.Bar>
      <AppShell.Main>
        {path === '' && <section>{/* Draw the app's first view here. */}</section>}
      </AppShell.Main>
    </AppShell>,
  ))
})
`

/** The editable kit starter, staged together in one draft. */
export let kitStarter = (title: string): Record<string, string> => ({
  'index.html': kitPage(title),
  'main.tsx': kitModule,
  'package.json': JSON.stringify(
    {
      dependencies: {
        '@yaks/ui': 'platform',
        '@yaks/ux': 'platform',
        react: '^19.3.0',
        'react-dom': '^19.3.0',
      },
    },
    null,
    2,
  ) + '\n',
})
