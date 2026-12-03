import { buttonFiles } from './prepare-buttons.ts'

type File = { path: string; content: string }

let replace = (
  source: string,
  find: string | RegExp,
  to: string | ((match: string) => string),
) => {
  let updated = source.replace(
    find,
    (match) => typeof to === 'string' ? to : to(match),
  )
  if (updated === source) {
    throw Error('Ancestry navigation could not find ' + find)
  }
  return updated
}

let shellPage = (html: string) => {
  html = html
    .replace(
      /<div class="brand">(?:<span class="mark">✳<\/span>)?<div><h1>Ancestry<\/h1><small>THE FAMILY ARCHIVE<\/small><\/div><\/div>/,
      '',
    )
    .replace(
      '<button id="archive-search-open"',
      '<button class="Ancestry_Search" id="archive-search-open"',
    )
  if (html.includes('paintRoute()')) return html
  html = replace(
    html,
    'class="AppShell_Bar"',
    'class="AppShell_Bar Ancestry_Header"',
  )
  html = replace(
    html,
    '<nav>',
    '<nav class="Ancestry_Nav" aria-label="Archive">',
  )
  html = replace(
    html,
    /<button data-tab="[^"]+"(?: class="active")?/g,
    (button) => button.replace(' class="active"', '') + ' class="Ancestry_Tab"',
  )
  html = replace(
    html,
    '<button id="myprofile"',
    '<button class="Ancestry_Profile" id="myprofile"',
  )
  return replace(
    html,
    '</head>',
    `<link rel="stylesheet" href="./navigation.css">
<script type="module" blocking="render">
  import { paintRoute } from './navigation.js'
  paintRoute()
</script></head>`,
  )
}

let page = (html: string) => {
  html = shellPage(html)
  if (html.includes('class="Tabs Ancestry_Tabs"')) return html
  if (!html.includes('href="https://yaks.app/_tabs.css"')) {
    html = replace(
      html,
      '<link rel="stylesheet" href="./navigation.css">',
      '<link rel="stylesheet" href="https://yaks.app/_tabs.css"><link rel="stylesheet" href="./navigation.css">',
    )
  }
  html = html.replace(
    /<div class="Tabs Ancestry_WorkspaceTabs"[^>]*>(.*?)<\/div>/s,
    '$1',
  )
  return replace(
    html,
    /(?:<button (?:type="button" )?data-tab="[^"]+" class="(?:Tabs_Tab )?Ancestry_Tab">[^<]+<\/button>\s*)+/,
    (buttons) =>
      '<div class="Tabs Ancestry_Tabs" role="group" aria-label="Archive views">' +
      buttons.replace(
        /<button (?:type="button" )?(data-tab="[^"]+") class="(?:Tabs_Tab )?Ancestry_Tab">/g,
        '<button type="button" $1 class="Tabs_Tab Ancestry_Tab">',
      ) + '</div>',
  )
}

let app = (js: string) => {
  if (js.includes('paintTab(t)')) return js
  js = replace(
    js,
    'tabs, routes, recordPath, recordHref',
    'tabs, routes, routeTab, paintTab, recordPath, recordHref',
  )
  js = replace(
    js,
    `document.querySelector('[data-tab="'+v+'"]').classList.toggle('active',v===t)}`,
    '}paintTab(t);',
  )
  return replace(
    js,
    `  const path=route.path.replace(/\\/$/,'');
  const part=path==='family-map'?'map':path||'tree',q=route.search;`,
    '  const part=routeTab(route),q=route.search;',
  )
}

let style = (css: string) =>
  css.replace(/(^|[{}])(\s*)header(?: small)?\s*\{[^{}]*\}/gm, '$1$2')

let workspace = (css: string) =>
  css.replace(
    /^ *body:has\(#treepage:not\(\[hidden\]\)\) (?:> header|\.brand|\.mark)[^{}]*\{[^{}]*\}\n/gm,
    '',
  )

/** Stage the navigation changes over the current Ancestry shell. */
export let navigationFiles = (shell: string): Promise<File[]> =>
  Promise.all(
    ([
      ['index.html', page],
      ['app.js', app],
      ['style.css', style],
      ['tree-workspace.css', workspace],
      ['navigation.js', undefined],
      ['navigation.css', undefined],
    ] as const).map(async ([path, update]) => {
      let content = update
        ? update(await Deno.readTextFile(`${shell}/${path}`))
        : await Deno.readTextFile(
          new URL(`./ancestry/${path}`, import.meta.url),
        )
      return { path, content }
    }),
  )

if (import.meta.main) {
  let [shell] = Deno.args
  let navigation = await navigationFiles(shell)
  let buttons = await buttonFiles(shell, navigation)
  let files = new Map(
    [...navigation, ...buttons].map((file) => [file.path, file]),
  )
  console.log(JSON.stringify([...files.values()]))
}
