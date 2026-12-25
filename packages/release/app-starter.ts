import { esc } from '@yaks/html/escape'

export { appSpecimens } from '@yaks/serving/app-style-guide'
export {
  APP_CONTROLS_CSS,
  APP_GUIDE_CSS,
  APP_SPECIMENS_JS,
} from '@yaks/platform/routes'

export let APP_SHELL_CSS = '/_app-shell.css'

let page = (title: string): string =>
  `<!doctype html>
<html lang="en" data-yak-kit>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${esc(title)}</title>
    <link rel="stylesheet" href="./theme.css">
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
`

// The page asks for the kit itself: `wearStock` links @yaks/ui's sheet ahead
// of theme.css before anything is drawn. A served release links that sheet in
// the page's head already (@yaks/serving/asset-url `withSheets`), so the
// first paint wears it.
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
        {/* The app's first view. It fills the window: places in a sidebar
            (Shell), a list beside what's picked (Panes), actions in the bar. */}
        {path === '' && <section></section>}
      </AppShell.Main>
    </AppShell>,
  ))
})
`

// The style guide is no file of the app's: the platform answers
// `./style-guide` for every app (app-style-guide.ts `guidePage`), wearing the
// app's theme, unless the app writes a guide of its own (D-497). The kit
// names the tokens; the app's theme sets them.
let theme = `:root {
  /* Set shared color and type tokens here. */
}

body {
  margin: 0;
  font: var(--size)/1.5 var(--font);
  color: var(--text);
  background: var(--bg);
}
`

let manifest = (dependencies: Record<string, string>) =>
  JSON.stringify({ dependencies }, null, 2) + '\n'

/** What app_new stages in a new app's first draft: a page module that
 * imports the platform's kit, never a copy of it, so the kit's fixes reach
 * every app. */
export let appStarter = (title: string): Record<string, string> => ({
  'index.html': page(title),
  'theme.css': theme,
  'main.tsx': kitModule,
  'package.json': manifest({
    '@yaks/ui': 'platform',
    '@yaks/ux': 'platform',
    react: '^19.3.0',
    'react-dom': '^19.3.0',
  }),
})
