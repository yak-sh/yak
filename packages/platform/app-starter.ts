import { esc } from './escape.ts'
import { type Host, url } from './host.ts'

export let APP_SHELL_CSS = '/_app-shell.css'

/** The editable first page of a newly created app. */
export let appStarter = (title: string, host: Host): string =>
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${esc(title)}</title>
    <link rel="stylesheet" href="${esc(url(host, APP_SHELL_CSS))}">
  </head>
  <body style="margin:0;font:1rem system-ui,sans-serif">
    <div class="AppShell">
      <header class="AppShell_Bar">
        <h1 class="AppShell_Label">${esc(title)}</h1>
        <!-- Add the app's most-used controls here. -->
      </header>
      <main class="AppShell_Main">
        <!-- Start with what the person came here to do. -->
      </main>
    </div>
  </body>
</html>
`
