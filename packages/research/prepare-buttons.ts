type File = { path: string; content: string }

let iconControls = new Set([
  'minus',
  'plus',
  'fit',
  'center',
  'inspector-toggle',
  'inspector-close',
])
let primaryControls = new Set([
  'person',
  'photoadd',
  'docadd',
  'storyadd',
  'lead',
])
let quietParts = new Set([
  'phototag',
  'personcard',
  'tup',
  'branch-toggle',
  'story-note',
  'edge-choice',
  'Profile_PortraitButton',
  'Profile_Value',
  'Lightbox_Close',
])

let buttons = (source: string) =>
  source.replace(/<button\b[^>]*>/g, (tag) => {
    let classes = tag.match(/\bclass="([^"]*)"/)?.[1]?.split(' ') ?? []
    if (
      classes.some((name) => ['Button', 'Tabs_Tab', 'Menu_Item'].includes(name))
    ) {
      return tag
    }
    let id = tag.match(/\bid="([^"]+)"/)?.[1] ?? ''
    let action = tag.match(/\bdata-action="([^"]+)"/)?.[1] ?? ''
    let icon = iconControls.has(id)
    let primary = classes.includes('primary') || classes.includes('active') ||
      tag.includes('type="submit"') || primaryControls.has(action)
    let variant = primary
      ? ' Button-go'
      : icon || classes.some((name) => quietParts.has(name))
      ? ' Button-quiet'
      : ''
    let kit = `Button Surface_Press${variant}${icon ? ' IconButton' : ''}`
    let control = tag.includes('type=')
      ? tag
      : tag.replace('<button', '<button type="button"')
    return control.includes('class="')
      ? control.replace(/class="(?:primary|active)?"?/, (match) =>
        match.endsWith('"') && match !== 'class="'
          ? `class="${kit}"`
          : `class="${kit} `)
      : control.replace('<button', `<button class="${kit}"`)
  })

let treeModes = (source: string) =>
  source.replace(
    /<div class="segments" data-workspace-view="tree">([\s\S]*?)<\/div>/,
    (_, modes: string) => {
      let tabs = modes.replace(/<button\b[^>]*>/g, (tag) => {
        let id = tag.match(/\bid="([^"]+)"/)?.[1]
        let on = id === 'connected'
        return `<button type="button" id="${id}" class="Tabs_Tab${
          on ? ' Tabs_Tab-on' : ''
        }" aria-pressed="${on}">`
      })
      return `<div class="Tabs tree-modes" data-workspace-view="tree" role="group" aria-label="Tree view">${tabs}</div>`
    },
  )

let toolbarIcons = (source: string) =>
  source.replace(
    /(<button\b[^>]*\bid="(?:portrait-mode|inspector-toggle|inspector-close)"[^>]*>)<svg aria-hidden="true"/g,
    '$1<svg class="Icon" aria-hidden="true"',
  )

let page = (source: string) =>
  buttons(
    toolbarIcons(treeModes(source)).replace(
      /<link rel="stylesheet" href="\.\/style\.css">/,
      (link) =>
        (source.includes('href="https://yaks.app/_button.css"')
          ? ''
          : '<link rel="stylesheet" href="https://yaks.app/_button.css">') +
        link,
    ),
  )

let script = (source: string) =>
  buttons(source)
    .replace(
      /classList\.toggle\('(?:active|Button-go)',mode===m\)/,
      "classList.toggle('Tabs_Tab-on',mode===m)",
    )
    .replace(
      /b\.classList\.toggle\('active',(b\.dataset\.(?:researchfilter|docfilter)===\w+)\)/g,
      (_, selected) =>
        `{const selected=${selected};b.classList.toggle('Button-go',selected);b.setAttribute('aria-pressed',String(selected));}`,
    )

let style = (source: string) =>
  source
    .replace('button,select,input,textarea{', 'select,input,textarea{')
    .replace(
      /button\{cursor:pointer;font-weight:600\}|button:hover\{border-color:#7b958a\}|button\.active,button\.primary\{[^}]*\}/g,
      '',
    )
    .replace(
      /(?:aside button|\.record button|nav button|\.zoom button|\.segments button|\.archive-search-types button|\.story-people button,\.story-sources button|\.fact-actions button,\.fact-citations button)\{[^}]*\}/g,
      '',
    )
    .replace(/\.firsthand-confirm\{background:[^}]*\}/, '')

let dark = (source: string) =>
  source
    .replace('  button, select, input, textarea,', '  select, input, textarea,')
    .replace(/^ {2}button:hover.*\n/m, '')
    .replace(/^ {2}button\.active, button\.primary,[^{]+\{[^}]+\}\n/m, '')
    .replace('.tag.ok, .firsthand-confirm {', '.tag.ok {')
    .replace(/^ {2}\.firsthand-confirm \{[^}]+\}\n/m, '')

let workspace = (source: string) =>
  source
    .replace(/\.tree-bar \.segments button[^{}]*\{[^}]*\}\n/g, '')
    .replace(
      '.tree-menu summary, .bar-actions > button, .view-controls button, .drawer-head button {',
      '.tree-menu summary {',
    )
    .replace(
      /\.tree-menu\[open\] > summary, \.tree-menu summary:hover, \.bar-actions > button:hover,\n[^{}]+\{/,
      '.tree-menu[open] > summary, .tree-menu summary:hover {',
    )
    .replace(
      '#treepage {\n',
      (line) =>
        source.includes('--tree-control:')
          ? line
          : line + '  --tree-control: max(44px, var(--tap));\n',
    )
    .replace(
      '.tree-bar #focus { height: 33px;',
      '.tree-bar #focus { height: var(--tree-control);',
    )
    .replace('.tree-bar .segments {\n', '.tree-bar .tree-modes {\n')
    .replace(
      '.bar-actions { margin-left: auto; }',
      (line) =>
        source.includes('--tree-control:') ? line : `${line}
.bar-actions > .Button { min-height: var(--tree-control); }
#tree-settings > summary { width: var(--tree-control); height: var(--tree-control); }`,
    )
    .replace(
      '  .tree-bar .segments { display: none; }',
      '  .tree-bar .tree-modes { display: none; }',
    )
    .replace(
      '#compact-view { display: block; height: 34px;',
      '#compact-view { display: block; height: var(--tree-control);',
    )

let paintings = (source: string) =>
  source
    .replace(/\.bar-actions > button\.portrait-mode \{[^}]*\}\n/, '')
    .replace(
      'width: 33px; padding: 0; justify-content: center;',
      'min-width: var(--tree-control); padding: 0; justify-content: center;',
    )

let profile = (source: string) =>
  buttons(
    source.replace(
      'class="Profile_Switch"',
      'class="Button Surface_Press Profile_Switch"',
    ),
  )

let profileStyle = (source: string) =>
  source
    .replace(
      /\.Profile_Switch \{[^}]+\}/,
      '.Profile_Switch {\n  display: inline-flex;\n  align-items: center;\n  text-decoration: none;\n}',
    )
    .replace(
      /\.Profile_Actions\.actions \{[^}]+\}/,
      '.Profile_Actions.actions {\n  display: contents;\n}',
    )
    .replace(
      '.Profile_Card:hover,\n.Profile_Switch:hover',
      '.Profile_Card:hover',
    )

let familyMap = (source: string) => {
  if (!source.includes("h('button',")) return source
  return source
    .replace(
      "import { h, render } from 'preact'",
      "import { Button } from '@yaks/ui/parts'\nimport { h, render } from 'preact'",
    )
    .replace(
      "h('button', { type: 'button', onClick: action",
      "h(Button, { type: 'button', onClick: action",
    )
}

/** Dress the controls rendered by the released archive shell. */
export let buttonFiles = (shell: string, navigation: File[]): Promise<File[]> =>
  Promise.all(
    ([
      ['index.html', page],
      ['app.js', script],
      ['style.css', style],
      ['dark.css', dark],
      ['tree-workspace.css', workspace],
      ['paintings-dna.css', paintings],
      ['family-map.css', undefined],
      ['family-map.js', familyMap],
      ['person-profile.js', profile],
      ['person-profile.css', profileStyle],
      [
        'archive-search.js',
        (source: string) =>
          buttons(source.replace("type===t?'active'", "type===t?'Button-go'")),
      ],
      ...['tree.js', 'dna.js', 'fact-evidence.js', 'stories.js', 'lightbox.js']
        .map((path) => [path, buttons] as const),
      ['person-actions.js', undefined],
      ['person-fields.js', undefined],
    ] as const).map(async ([path, update]) => ({
      path,
      content: update
        ? update(
          navigation.find((file) => file.path === path)?.content ??
            await Deno.readTextFile(`${shell}/${path}`),
        )
        : await Deno.readTextFile(
          new URL(`./ancestry/${path}`, import.meta.url),
        ),
    })),
  )
