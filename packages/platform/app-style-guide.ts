import { appGuide, appGuideParts } from '@yaks/ui'
import { Worn } from '@yaks/ui/guide'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { esc } from './escape.ts'
import type { ReadPartial } from './partials.ts'
import { FILE } from './release-file.ts'
import { decodeHTMLAttribute } from 'entities'
import { APP_GUIDE_ASSETS, APP_GUIDE_CSS, APP_SPECIMENS_JS } from './routes.ts'

export let styleGuideRead = (method: string, path: string) =>
  (method == 'GET' || method == 'HEAD') &&
  ['/style-guide', '/style-guide/', '/style-guide.html'].includes(path)

/** Generate the stock examples once for the platform's shared guide asset. */
export let appSpecimens = () =>
  `document.getElementById('kit-specimens').innerHTML = ${
    JSON.stringify(renderToStaticMarkup(h(Worn, {
      parts: appGuideParts,
      composition: appGuide,
    })))
  }\n`

/** A live inventory of controls wearing the same theme as the app. */
export let appStyleGuide = (
  title: string,
  controls: string,
  examples: string,
  style?: string,
): string =>
  `<!doctype html>
<html lang="en" data-yak-kit>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${esc(title)} style guide</title>
  <link rel="icon" href="data:,">
  <link rel="stylesheet" href="${esc(controls)}">
  ${style ?? '<link rel="stylesheet" href="./theme.css">'}
  <script defer src="${esc(examples)}"></script>
  <style data-yak-guide>
    html:has(body.KitGuide) { block-size: auto; overflow: visible; }
    html:has(#guide-light:checked) { color-scheme: light; }
    html:has(#guide-dark:checked) { color-scheme: dark; }
    body.KitGuide { display: block; position: static; block-size: auto; overflow: visible;
      box-sizing: border-box; margin: 0 auto; padding: var(--gap); font: var(--size)/1.5 var(--font);
      max-width: 72rem; color-scheme: inherit; color: CanvasText; background: Canvas; }
    .KitGuide_Title,
    #kit-specimens :is(.Catalog_Heading, .Catalog_Title, .Catalog_Sub, .Gallery_Caption) {
      color: CanvasText;
    }
    #kit-specimens .Gallery_Stage { color: var(--text); }
    .KitGuide_Stage { display: block; position: static; block-size: auto; overflow: visible;
      box-sizing: border-box; margin-block: var(--gap); padding: var(--gap);
      border: 1px solid var(--border2); }
    .KitGuide:has(#guide-phone:checked) .KitGuide_Stage { inline-size: min(100%, 390px); }
    .KitGuide fieldset { display: inline-flex; flex-wrap: wrap; gap: var(--half-gap); }
  </style>
</head>
<body class="KitGuide">
  <h1 class="KitGuide_Title">${esc(title)} style guide</h1>
  <p>${
    style == null
      ? 'Edit <code>theme.css</code> in the app’s draft and use this page to check the change.'
      : 'Use this page to check the app’s theme as you edit it in the draft.'
  }</p>
  <fieldset>
    <legend>Color scheme</legend>
    <label><input type="radio" name="scheme" checked> System</label>
    <label><input type="radio" name="scheme" id="guide-light"> Light</label>
    <label><input type="radio" name="scheme" id="guide-dark"> Dark</label>
  </fieldset>
  <fieldset>
    <legend>Width</legend>
    <label><input type="radio" name="width" checked> Available width</label>
    <label><input type="radio" name="width" id="guide-phone"> Phone</label>
  </fieldset>
  <main class="KitGuide_Stage">
    <div id="kit-specimens"></div>
    <div id="app-specimens"></div>
  </main>
</body>
</html>
`

// The few HTMLRewriter shapes `entryStyles` reads (Workers' global).
type Element = {
  getAttribute(name: string): string | null
  onEndTag(fn: () => void): void
}
type Rewriter = {
  on(
    selector: string,
    handler: {
      element?(el: Element): void
      text?(text: { text: string }): void
    },
  ): Rewriter
  transform(page: Response): Response
}
declare let HTMLRewriter: { new (): Rewriter }

let attribute = (el: Element, name: string) => {
  let value = el.getAttribute(name)
  return value == null ? null : decodeHTMLAttribute(value)
}
let href = (el: Element, base: URL) =>
  URL.parse(attribute(el, 'href') ?? '', base)
let CSS_LINK = 'link[rel~="stylesheet" i][href]'

/** Copy the entry page's stylesheet references and inline sheets into its
 * generated guide. Scripts and other page markup stay in the app. */
export let entryStyles = async (html: string, address: string) => {
  let from = new URL(address)
  let base = from, based = false, css = '', inline = false
  await new HTMLRewriter()
    .on('base[href]', {
      element: (el) => {
        if (based) return
        base = href(el, from) ?? from
        based = true
      },
    })
    .on(CSS_LINK, {
      element: (el) => {
        let to = href(el, base)
        if (
          !to || !['http:', 'https:'].includes(to.protocol) ||
          to.username || to.password ||
          APP_GUIDE_ASSETS.includes(to.pathname) ||
          el.getAttribute('disabled') != null ||
          el.getAttribute('rel')?.toLowerCase().split(/\s+/).includes(
            'alternate',
          )
        ) return
        let attrs = ['media', 'integrity', 'crossorigin', 'referrerpolicy']
          .map((name) => {
            let value = attribute(el, name)
            return value == null ? '' : ` ${name}="${esc(value)}"`
          }).join('')
        css += `<link rel="stylesheet" href="${esc(to.href)}"${attrs}>\n`
      },
    })
    .on('style', {
      element: (el) => {
        let type = el.getAttribute('type')?.trim().toLowerCase()
        if (type && type != 'text/css') return
        let media = attribute(el, 'media')
        css += media == null ? '<style>' : `<style media="${esc(media)}">`
        inline = true
        el.onEndTag(() => {
          css += '</style>\n'
          inline = false
        })
      },
      text: (chunk) => {
        if (inline) css += chunk.text
      },
    })
    .transform(new Response(html)).text()
  return css
}

/** An authored guide wins. A catch-all index or a missing page gets the kit
 * guide, using only styles from the same draft or release. */
export let guidePage = async (
  page: Response,
  read: ReadPartial,
  title: string,
  address: string,
) => {
  let index = page.status == 200 && page.headers.get(FILE) == 'index.html'
  if (!index && page.status != 404) return page
  let entry = index && page.body ? await page.text() : await read('index.html')
  if (!index || !page.bodyUsed) await page.body?.cancel()
  let style = entry ? await entryStyles(entry, address) : ''
  if (!style && await read('theme.css') != null) {
    style = '<link rel="stylesheet" href="./theme.css">'
  }
  return new Response(
    appStyleGuide(
      title,
      new URL(APP_GUIDE_CSS, address).href,
      new URL(APP_SPECIMENS_JS, address).href,
      style,
    ),
    {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        [FILE]: 'style-guide.html',
      },
    },
  )
}
