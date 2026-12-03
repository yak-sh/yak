import { appGuide, appGuideParts } from '@yaks/ui'
import { Worn } from '@yaks/ui/guide'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { esc } from './escape.ts'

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
  <link rel="stylesheet" href="./theme.css">
  <script defer src="${esc(examples)}"></script>
  <style>
    html:has(#guide-light:checked) { color-scheme: light; }
    html:has(#guide-dark:checked) { color-scheme: dark; }
    body.KitGuide { box-sizing: border-box; margin: 0 auto; padding: var(--gap); font: var(--size)/1.5 var(--font);
      color: var(--text); background: var(--bg); max-width: 72rem; }
    .KitGuide_Stage { box-sizing: border-box; margin-block: var(--gap); padding: var(--gap);
      color: var(--text); background: var(--bg); border: 1px solid var(--border2); }
    .KitGuide:has(#guide-phone:checked) .KitGuide_Stage { inline-size: min(100%, 390px); }
    .KitGuide fieldset { display: inline-flex; flex-wrap: wrap; gap: var(--half-gap); }
  </style>
</head>
<body class="KitGuide">
  <h1>${esc(title)} style guide</h1>
  <p>Edit <code>theme.css</code> in the app’s draft and use this page to check the change.</p>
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
