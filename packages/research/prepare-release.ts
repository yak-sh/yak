import {
  personMenuApp,
  personMenuPage,
  workspaceApp,
  workspacePage,
  workspaceTree,
} from './ancestry-workspace.ts'
import { personProfileApp, personProfilePage } from './ancestry-profile.ts'
import { manifest } from './manifest.ts'

type File = { path: string; content: string }
let here = new URL('./', import.meta.url)

let replace = (content: string, from: string, to: string) => {
  if (content.includes(to)) return content
  if (!content.includes(from)) throw Error('The Ancestry profile has changed.')
  return content.replace(from, to)
}

let profileData = (data: string) =>
  replace(
    replace(
      data,
      '.ancestor_person&?doc"',
      '.ancestor_person&?doc&?research_person_link"',
    ),
    '...x.ancestor_person,doc:',
    '...x.ancestor_person,research_person_link:x.research_person_link,doc:',
  )

let personLinkFile = async () => ({
  path: 'person-link.js',
  content: await Deno.readTextFile(new URL('person-link.js', here)),
})

let fromRelease = (shell: string) => {
  let root = new URL(shell + '/', 'file://' + Deno.cwd() + '/')
  return (path: string) => Deno.readTextFile(new URL(path, root))
}

let profilePage = (page: string) => personProfilePage(personMenuPage(page))
let profileApp = (app: string) => personProfileApp(personMenuApp(app))

let patchFile = async (
  read: (path: string) => Promise<string>,
  path: string,
  update: (source: string) => string,
): Promise<File> => ({ path, content: update(await read(path)) })

export let personProfileFiles = async (shell: string): Promise<File[]> => {
  let read = fromRelease(shell)
  return await Promise.all([
    patchFile(read, 'index.html', profilePage),
    patchFile(read, 'app.js', profileApp),
    personLinkFile(),
    ...[
      'person-actions.js',
      'person-fields.js',
      'person-profile.js',
      'person-profile.css',
    ]
      .map(async (path) => ({
        path,
        content: await Deno.readTextFile(new URL('ancestry/' + path, here)),
      })),
  ])
}

let lookupNotes = `### Collaborative research

Research → Work queue lists open work by source. A task's work_lookup{source,
query} points to work_source{url, agents}. Its research_lookup{person, parish,
years, volume} narrows the search. Read the existing task and its attempts
before searching. Agents work through permitted routes with agents=true.
For ArkivDigital and other sources requiring a person, set the next lookup
and release your claim so it is available in Needs a person or that source's
list. Log a blocked or unsuccessful search with its exact scope and query.

Use the native claim lease and token with $was. Use work_attempt for every
meaningful search, work_evidence for findings, and work_question/work_handoff
comments for questions or handoffs. Record result saves the search, and
for a find, its transcription, page or image, and direct link when available.
Set another lookup to keep the lead open. Otherwise saving closes the task.
Shared task marks own status. Keep genealogy_lead and research_log history
and person links. General journal entries can stand alone. See
https://yaks.app/docs/store.md#shared-work-queues.

Keep distinct candidate identities and relationships. Use relationship_case
with one kinship per option and work with kinship_evidence and the original
citation. Resolve exclusive cases with compare-and-set on choice and status
while adjusting alternatives together. The tree shows accepted and, when
enabled, unique provisional links. Save originals lawfully, with provenance.
Use stable aliases for imports.`

/** Extend the current Ancestry release's research files. */
export let researchFiles = async (shell: string): Promise<File[]> => {
  let read = fromRelease(shell)
  return await Promise.all([
    patchFile(read, 'NOTES.md', (notes) => {
      if (notes.includes(lookupNotes)) return notes
      let protocol = /^Collaborative research protocol: .+$/m
      if (!protocol.test(notes)) {
        throw Error('Ancestry’s research notes changed.')
      }
      return notes.replace(protocol, () => lookupNotes)
    }),
    patchFile(read, 'vocab.json', (vocab) => {
      let live = JSON.parse(vocab)
      live.$defs.research_lookup = manifest().$defs!.research_lookup
      return JSON.stringify(live, null, 2) + '\n'
    }),
    Deno.readTextFile(new URL('ancestry-research-queue.js', here)).then(
      (content) => ({ path: 'research-queue.js', content }),
    ),
  ])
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
  let read = fromRelease(shell)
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
    await personLinkFile(),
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
      patchFile(read, 'index.html', (page) => profilePage(workspacePage(page))),
      patchFile(read, 'app.js', (app) => profileApp(workspaceApp(app))),
      patchFile(read, 'tree.js', workspaceTree),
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
  if (app === 'history') {
    return [
      ...await filesFrom(new URL('history/', here)),
      ...map,
      {
        path: 'kit/timeline.ts',
        content: await Deno.readTextFile(new URL('../maps/timeline.ts', here)),
      },
      vocab,
      await personLinkFile(),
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
    ...workspace,
    vocab,
    { path: 'data.js', content: profileData(live.get('data.js') ?? '') },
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
  if (app === 'person' && shell) {
    console.log(JSON.stringify(await personProfileFiles(shell)))
    Deno.exit()
  }
  if (app === 'workspace' && shell) {
    console.log(JSON.stringify(await workspaceFiles(shell)))
    Deno.exit()
  }
  if (app === 'research' && shell) {
    console.log(JSON.stringify(await researchFiles(shell)))
    Deno.exit()
  }
  if (app !== 'ancestry' && app !== 'history') {
    throw Error('Choose ancestry, history, person, research or workspace.')
  }
  console.log(JSON.stringify(await releaseFiles(app, shell)))
}
