import {
  personMenuApp,
  personMenuPage,
  workspaceApp,
  workspacePage,
  workspaceTree,
} from './ancestry-workspace.ts'
import {
  personProfileApp,
  personProfileEvidence,
  personProfilePage,
} from './ancestry-profile.ts'
import { manifest } from './manifest.ts'
import { vocabFormat } from '@yaks/vocab'
import { ancestryReview } from './ancestry-review.ts'
import { researchApp, researchPage } from './ancestry-research-page.ts'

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
    patchFile(read, 'fact-evidence.js', personProfileEvidence),
    personLinkFile(),
    ...[
      'person-actions.js',
      'person-fields.js',
      'person-media.js',
      'person-profile.js',
      'person-profile.css',
      'person-records.js',
      'profile-view.css',
    ]
      .map(async (path) => ({
        path,
        content: await Deno.readTextFile(new URL('ancestry/' + path, here)),
      })),
  ])
}

let lookupNotes = `### Collaborative research

Research starts with the lookups that need a person. It accepts original PDFs
and images, or Not found with an optional note. Each lead has an Operator
conversation. Read and discuss the originals, record findings and revise them
after a reply in that conversation. Set
work_lookup{source, query, url} and research_lookup{archive, parish, volume,
years, page, person} before handing off. Include record links where available.
Search only permitted routes with work_source{url, agents} set to agents=true.

Read the attempt and evidence named by work_review{attempt, evidence}. Read
the evidence's attachment or follow work_original{evidence, attachment,
position} to read all parts of one record. Read PDF text or OCR from
document_page{document, page, location, text}, or read the image. Keep the
transcription and page-specific facts
with work_evidence{task, source, attachment, locator}, and cite the original.
The app sends new submissions to the lead's Operator conversation. Read the
whole original and look for evidence outside the requested record type.
Distinguish supported findings from candidates. Start your reply with a short
result and include links and reasoning below it. If anything fails, preserve
the original and tell the person what was blocked.
In the same guarded write, clear the review and either set the next concrete
lookup and its details or complete the lead. Ask any question in the
conversation.
Keep previous attempts, negative scope, source access and lead IDs.

Keep distinct candidate identities and relationships. Use relationship_case
with one kinship per option and work with kinship_evidence and the original
citation. Resolve exclusive cases with compare-and-set on choice and status
while adjusting alternatives together. The tree shows accepted and, when
enabled, unique provisional links. Save originals lawfully, with provenance.
Use stable aliases for imports.`

/** Update the review workflow and worklist in a released Ancestry shell. */
export let researchReviewFiles = async (shell: string): Promise<File[]> => {
  let read = fromRelease(shell)
  return await Promise.all([
    patchFile(read, 'vocab.json', (vocab) => {
      let live = vocabFormat.read(JSON.parse(vocab))
      live.$defs.research_lookup = manifest().$defs!.research_lookup
      for (let name of Object.keys(live.$defs)) {
        if (name.startsWith('research_review_')) delete live.$defs[name]
      }
      return JSON.stringify(vocabFormat.write(live), null, 2) + '\n'
    }),
    {
      path: 'seed/research-review.json',
      content: JSON.stringify(ancestryReview, null, 2) + '\n',
    },
    Deno.readTextFile(new URL('ancestry-research-queue.js', here)).then(
      (content) => ({ path: 'research-queue.js', content }),
    ),
  ])
}

/** Extend the current Ancestry release's research files. */
export let researchFiles = async (shell: string): Promise<File[]> => {
  let read = fromRelease(shell)
  return await Promise.all([
    ...await researchReviewFiles(shell),
    patchFile(read, 'index.html', researchPage),
    patchFile(read, 'app.js', researchApp),
    patchFile(read, 'NOTES.md', (notes) => {
      if (notes.includes(lookupNotes)) return notes
      let protocol =
        /^### Collaborative research\n[\s\S]*?(?=\n\nWhen a source|(?![\s\S]))|^Collaborative research protocol: .+$/m
      if (!protocol.test(notes)) {
        throw Error('Ancestry’s research notes changed.')
      }
      return notes.replace(protocol, () => lookupNotes)
    }),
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
      patchFile(read, 'fact-evidence.js', personProfileEvidence),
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
    content: JSON.stringify(
      vocabFormat.write(manifest(app === 'ancestry')),
      null,
      2,
    ) + '\n',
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
  if (app === 'research-review' && shell) {
    console.log(JSON.stringify(await researchReviewFiles(shell)))
    Deno.exit()
  }
  if (app !== 'ancestry' && app !== 'history') {
    throw Error(
      'Choose ancestry, history, person, research, research-review or workspace.',
    )
  }
  console.log(JSON.stringify(await releaseFiles(app, shell)))
}
