import { esc } from './escape.ts'

export { appSpecimens } from './app-style-guide.ts'
export { APP_GUIDE_CSS, APP_SPECIMENS_JS } from './routes.ts'

export let APP_SHELL_CSS = '/_app-shell.css'

let head = (title: string, kit: boolean) =>
  `<!doctype html>
<html lang="en"${kit ? ' data-yak-kit' : ''}>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${esc(title)}</title>
    <link rel="stylesheet" href="./theme.css">`

/** The editable first page of a newly created app: plain HTML, wearing only
 * what its own files say. The kit starter is the one that asks for the kit. */
export let appStarter = (title: string): string =>
  `${head(title, false)}
  </head>
  <body>
    <header>
      <h1>${esc(title)}</h1>
    </header>
    <main>
      <section data-view="">
        <!-- Start with what the person came here to do. -->
      </section>
    </main>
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
  `${head(title, true)}
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
`

// The page asks for the kit itself: `wearStock` links @yaks/ui's sheet ahead
// of theme.css before anything is drawn. The platform adds no CSS to a page.
let kitModule = `import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { AppShell, Button } from '@yaks/ui'
import { wearStock } from '@yaks/ui/stock'

await wearStock()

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
// app's theme, unless the app writes a guide of its own (D-497). The kit's
// theme names the tokens; a plain page has none until its theme sets them.
let theme = (body: string): Record<string, string> => ({
  'theme.css': `:root {
  /* Set shared color and type tokens here. */
}

body {
  margin: 0;
  ${body}
}
`,
})

let manifest = (dependencies: Record<string, string>) =>
  JSON.stringify({ dependencies }, null, 2) + '\n'

/** The HTML starter and its theme share one draft. */
export let plainStarter = (title: string): Record<string, string> => ({
  'index.html': appStarter(title),
  ...theme('font: 1rem/1.5 system-ui, sans-serif;'),
})

/** The editable kit starter, staged together in one draft. */
export let kitStarter = (title: string): Record<string, string> => ({
  'index.html': kitPage(title),
  ...theme(`font: var(--size)/1.5 var(--font);
  color: var(--text);
  background: var(--bg);`),
  'main.tsx': kitModule,
  'package.json': manifest({
    '@yaks/ui': 'platform',
    '@yaks/ux': 'platform',
    react: '^19.3.0',
    'react-dom': '^19.3.0',
  }),
})
