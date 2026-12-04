import { esc } from './escape.ts'
import { type Host, url } from './host.ts'
import { APP_CONTROLS_CSS } from './routes.ts'

export { appSpecimens } from './app-style-guide.ts'
export { APP_CONTROLS_CSS, APP_SPECIMENS_JS } from './routes.ts'

export let APP_SHELL_CSS = '/_app-shell.css'

let head = (title: string, host: Host) =>
  `<!doctype html>
<html lang="en" data-yak-kit>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${esc(title)}</title>
    <link rel="stylesheet" href="${esc(url(host, APP_CONTROLS_CSS))}">
    <link rel="stylesheet" href="./theme.css">`

/** The editable first page of a newly created app. */
export let appStarter = (title: string, host: Host): string =>
  `${head(title, host)}
  </head>
  <body>
    <div class="AppShell">
      <header class="AppShell_Bar">
        <h1 class="AppShell_Label">${esc(title)}</h1>
        <a class="Button" href="./style-guide">Style guide</a>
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

let kitPage = (title: string, host: Host): string =>
  `${head(title, host)}
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
`

let kitModule = `import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { AppShell, Button } from '@yaks/ui'

let { router } = await import(new URL('api/client.js', document.baseURI).href)
let mount = document.querySelector('#app')!
let root = createRoot(mount)
let app = router({ scroll: () => mount.querySelector('main') })

// Link to views with <a data-route href="view"> and give each a path.
app.start(({ path }: { path: string }) => {
  flushSync(() => root.render(
    <AppShell>
      <AppShell.Bar>
        <AppShell.Label as="h1">{document.title}</AppShell.Label>
        <Button as="a" href="./style-guide">Style guide</Button>
      </AppShell.Bar>
      <AppShell.Main>
        {path === '' && <section>{/* Draw the app's first view here. */}</section>}
      </AppShell.Main>
    </AppShell>,
  ))
})
`

// The style guide is no file of the app's: the platform answers
// `./style-guide` for every app (app-style-guide.ts `guidePage`), wearing the
// app's theme, unless the app writes a guide of its own (D-497).
let themeFiles = (): Record<string, string> => ({
  'theme.css': `:root {
  /* Set shared color and type tokens here. */
}

@layer yak-app {
  body {
    margin: 0;
    font: var(--size)/1.5 var(--font);
    color: var(--text);
    background: var(--bg);
  }
}
`,
})

/** The HTML starter and its theme share one draft. */
export let plainStarter = (
  title: string,
  host: Host,
): Record<string, string> => ({
  'index.html': appStarter(title, host),
  ...themeFiles(),
})

/** The editable kit starter, staged together in one draft. */
export let kitStarter = (
  title: string,
  host: Host,
): Record<string, string> => ({
  'index.html': kitPage(title, host),
  ...themeFiles(),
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
