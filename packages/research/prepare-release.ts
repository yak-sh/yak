import {
  personMenuApp,
  personMenuPage,
  workspaceApp,
  workspacePage,
  workspaceTree,
} from './ancestry-workspace.ts'
import { manifest } from './manifest.ts'

type File = { path: string; content: string }
let here = new URL('./', import.meta.url)

let replace = (content: string, from: string, to: string) => {
  if (content.includes(to)) return content
  if (!content.includes(from)) throw Error('The Ancestry profile has changed.')
  return content.replace(from, to)
}

let profiles = (live: Map<string, string>): File[] => {
  let app = live.get('app.js') ?? ''
  let data = live.get('data.js') ?? ''
  let profile = 'function drawDetail()'
  let link = 'historyProfile(p.research_person_link)+'
  return [{
    path: 'app.js',
    content: replace(
      replace(
        app,
        profile,
        'function historyProfile(link) {\n' +
          '  let url = personLink(link)\n' +
          "  return url ? '<p><a rel=\"noreferrer\" href=\"'+E(url)+'\">Open History profile</a></p>' : ''\n" +
          '}\n' + profile,
      ),
      'factEvidence.section(p)+',
      link + 'factEvidence.section(p)+',
    ).replace(
      /^(?!import \{ personLink \})/,
      "import { personLink } from './person-link.js'\n",
    ),
  }, {
    path: 'data.js',
    content: replace(
      replace(
        data,
        '.ancestor_person&?doc"',
        '.ancestor_person&?doc&?research_person_link"',
      ),
      '...x.ancestor_person,doc:',
      '...x.ancestor_person,research_person_link:x.research_person_link,doc:',
    ),
  }]
}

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

/** Stage the workspace against the current Ancestry release. */
export let workspaceFiles = async (shell: string): Promise<File[]> => {
  let root = new URL(shell + '/', 'file://' + Deno.cwd() + '/')
  let read = (path: string) => Deno.readTextFile(new URL(path, root))
  let patch = async (path: string, update: (file: string) => string) => ({
    path,
    content: update(await read(path)),
  })
  let map = [
    'ancestry.js',
    'evidence.js',
    'model.js',
    'store.js',
    'topics.js',
    'tracks.js',
  ]
  return [
    ...await filesFrom(new URL('ancestry/', here)),
    {
      path: 'menu.css',
      content: await Deno.readTextFile(new URL('../ui/Menu.css', here)),
    },
    ...await Promise.all(map.map(async (name) => ({
      path: 'map/' + name,
      content: await Deno.readTextFile(new URL('map/' + name, here)),
    }))),
    ...await Promise.all(['timeline.ts', 'tracks.ts'].map(async (name) => ({
      path: 'kit/' + name,
      content: await Deno.readTextFile(new URL('../maps/' + name, here)),
    }))),
    ...await Promise.all([
      patch('index.html', (page) => personMenuPage(workspacePage(page))),
      patch('app.js', (app) => personMenuApp(workspaceApp(app))),
      patch('tree.js', workspaceTree),
    ]),
  ]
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
  let personLink = {
    path: 'person-link.js',
    content: await Deno.readTextFile(new URL('person-link.js', here)),
  }
  if (app === 'history') {
    return [
      ...await filesFrom(new URL('history/', here)),
      ...map,
      {
        path: 'kit/timeline.ts',
        content: await Deno.readTextFile(new URL('../maps/timeline.ts', here)),
      },
      vocab,
      personLink,
    ]
  }
  if (!shell) throw Error('Supply the live Ancestry shell directory.')
  let live = new Map(
    (await filesFrom(new URL(shell + '/', 'file://' + Deno.cwd() + '/')))
      .map(({ path, content }) => [path, content]),
  )
  let pkg = JSON.parse(live.get('package.json') ?? '')
  pkg.dependencies['@yaks/maps'] = 'platform'
  let guidance =
    'Map shows family births, marriages, homes and burials. Link a georeferenced scan to a person with document_subject{document, subject, role, note} to offer it as a historical overlay on this map.'
  let notes = live.get('NOTES.md')?.trimEnd() ?? ''
  let workspace = await workspaceFiles(shell)
  return [
    ...workspace.filter(({ path }) => path !== 'app.js'),
    vocab,
    personLink,
    ...profiles(live).map((file) =>
      file.path === 'app.js'
        ? { ...file, content: personMenuApp(workspaceApp(file.content)) }
        : file
    ),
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
  if (app === 'workspace' && shell) {
    console.log(JSON.stringify(await workspaceFiles(shell)))
    Deno.exit()
  }
  if (app !== 'ancestry' && app !== 'history') {
    throw Error('Choose ancestry, history or workspace.')
  }
  console.log(JSON.stringify(await releaseFiles(app, shell)))
}
