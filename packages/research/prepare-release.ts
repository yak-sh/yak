import { manifest } from './manifest.ts'

type File = { path: string; content: string }
let here = new URL('./', import.meta.url)

let filesFrom = async (dir: URL): Promise<File[]> => {
  let files: File[] = []
  for await (let entry of Deno.readDir(dir)) {
    if (entry.isFile) {
      files.push({
        path: entry.name,
        content: await Deno.readTextFile(new URL(entry.name, dir)),
      })
    }
  }
  return files
}

/** Build the existing apps' file patches. The Ancestry shell comes from its
 * current release, along with its private content and original routes. */
export let releaseFiles = async (
  app: 'ancestry' | 'history',
  shell?: string,
): Promise<File[]> => {
  let map = (await filesFrom(new URL('map/', here)))
    .filter(({ path }) =>
      path !== (app === 'ancestry' ? 'history.js' : 'ancestry.js')
    )
    .map((file) => ({ ...file, path: 'map/' + file.path }))
  let vocab = {
    path: 'vocab.json',
    content: JSON.stringify(manifest(app === 'ancestry'), null, 2) + '\n',
  }
  if (app === 'history') {
    return [...await filesFrom(new URL('history/', here)), ...map, vocab]
  }
  if (!shell) throw Error('Supply the live Ancestry shell directory.')
  let live = new Map(
    (await filesFrom(new URL(shell + '/', 'file://' + Deno.cwd() + '/')))
      .map(({ path, content }) => [path, content]),
  )
  let index = live.get('index.html') ?? ''
  let docs = '<button data-tab="documents">Documents</button>'
  if (!index.includes(docs)) throw Error('The Ancestry navigation has changed.')
  let mapLink = '<a class="Ancestry_MapLink" href="./map.html">Map</a>'
  let style = live.get('style.css') ?? ''
  let navStyle =
    '\n.Ancestry_MapLink{align-self:center;padding:7px 9px;font-size:12px;color:var(--green)}\n'
  let pkg = JSON.parse(live.get('package.json') ?? '')
  pkg.dependencies['@yaks/maps'] = 'platform'
  let guidance =
    'The Family map shows family events and place records. Link a georeferenced scan to a person with document_subject{document, subject, role, note} to offer it as a historical overlay on this map.'
  let notes = live.get('NOTES.md')?.trimEnd() ?? ''
  return [
    ...await filesFrom(new URL('ancestry/', here)),
    ...map,
    vocab,
    {
      path: 'index.html',
      content: index.includes(mapLink)
        ? index
        : index.replace(docs, docs + mapLink),
    },
    {
      path: 'style.css',
      content: style.includes(navStyle) ? style : style + navStyle,
    },
    { path: 'package.json', content: JSON.stringify(pkg, null, 2) + '\n' },
    {
      path: 'NOTES.md',
      content: notes.includes(guidance)
        ? notes + '\n'
        : notes + '\n\n' + guidance + '\n',
    },
  ]
}

if (import.meta.main) {
  let [app, shell] = Deno.args
  if (app !== 'ancestry' && app !== 'history') {
    throw Error('Choose ancestry or history.')
  }
  console.log(JSON.stringify(await releaseFiles(app, shell)))
}
