type File = { path: string; content: string }

const sources = new URL('./faces/', import.meta.url)
const files = [
  'faces.js',
  'faces.css',
  'archive-clues.js',
  'face-clues.js',
  'face-editor.js',
  'face-review.js',
  'face-picker.js',
  'face-workspace.js',
  'photo-details.js',
]

const tools = `<details class="face-workflow" id="face-tools" hidden>
  <summary>Import and review faces</summary>
  <div class="FaceReview_Import" id="face-import"></div>
  <p id="face-import-status" role="status"></p>
  <div id="face-queue"></div>
</details>`
const dialog =
  `<dialog class="Layer Modal FaceReview" id="face-photo-review" aria-label="Face review">
  <div class="Modal_Body Card FaceReview_Root" id="face-photo-tagger"></div>
</dialog>`

const replace = (
  source: string,
  find: string | RegExp,
  text: string | ((match: string) => string),
): string => {
  if (typeof text === 'string' && source.includes(text)) return source
  const updated = source.replace(
    find,
    (match) => typeof text === 'function' ? text(match) : text,
  )
  if (updated === source) throw Error(`Ancestry no longer has ${find}`)
  return updated
}

const html = (index: string): string =>
  replace(
    replace(
      replace(
        index,
        /<details[^>]*id="face-tools"[^>]*>[\s\S]*?<\/details>/,
        tools,
      ),
      /<dialog[^>]*id="face-photo-review"[^>]*>[\s\S]*?<\/dialog>/,
      dialog,
    ),
    '</head>',
    '<link rel="stylesheet" href="./faces.css"></head>',
  )

const script = (app: string): string => {
  if (app.includes('syncPhotoRoute(part')) return app
  app = replace(
    app,
    /import \{[^\n]*\} from ['"]\.\/faces\.js['"];?/,
    "import { canReviewFaces, canScan, drawPhotoGrid, prepareFaces, reviewPerson, reviewPhoto, syncPhotoRoute } from './faces.js';",
  )
  app = replace(
    app,
    "if(type==='reviewfaces')return await reviewPhoto(photoBy(id));",
    "if(type==='reviewfaces')return await reviewPhoto(photoBy(id)||docBy(id));\nif(type==='photosuggestions')return reviewPerson(id);",
  )
  app = replace(
    app,
    "btn('photoattach',p.eid,'Link existing photo')",
    (match) =>
      match +
      "+(canReviewFaces()?btn('photosuggestions',p.eid,'Suggested photos'):'')",
  )
  app = replace(
    app,
    "btn('docedit',d.eid,'Edit')",
    (match) =>
      "(image&&canScan(d)?btn('reviewfaces',d.eid,'Review faces'):'')+" + match,
  )
  app = replace(
    app,
    /\$\('#photoslist'\)\.innerHTML=db\.photos\.length\?[^\n]*?;/,
    'drawPhotoGrid();',
  )
  app = replace(
    app,
    'if(!location.hash||!tabs.includes(part))syncRoute(true);}',
    "if(!location.hash||!tabs.includes(part))syncRoute(true);syncPhotoRoute(part==='photos'?q.get('id'):null);}",
  )
  return replace(
    app,
    'prepareFaces(account);',
    `prepareFaces(account,{
    href:id=>recordHref('photos',id),personHref,sourceHref:id=>recordHref('research',id),act:action,
    open:id=>{history.pushState(null,'',recordHref('photos',id));applyRoute();},
    closed:id=>{if(location.hash===recordHref('photos',id)){recordFocus=null;syncRoute(true);}},
  });`,
  )
}

const style = (css: string): string =>
  css
    .replace(
      /^\.(?:face-consent(?:-check)?|face-photo-dialog|FaceTagger_Photo|FaceImport_Review)\{[^\n]*\}\n/gm,
      '',
    )
    .replace(
      /\/\* Keep a face and its Review control together[^\n]*\*\/[\s\S]*?\.face-clue-hint\{[^}]*\}\n/,
      '',
    )

/** Apply face-specific changes to the latest private Ancestry release. */
export const releaseFaces = async (shell: string): Promise<File[]> => {
  const read = (path: string) => Deno.readTextFile(`${shell}/${path}`)
  const [index, app, css, ...parts] = await Promise.all([
    read('index.html'),
    read('app.js'),
    read('style.css'),
    ...files.map((path) => Deno.readTextFile(new URL(path, sources))),
  ])
  const edited = [
    { path: 'index.html', content: html(index) },
    { path: 'app.js', content: script(app) },
    { path: 'style.css', content: style(css) },
  ]
  return [...edited, ...files.map((path, i) => ({ path, content: parts[i] }))]
}

if (import.meta.main) {
  if (!Deno.args[0]) {
    throw Error('Supply the current Ancestry release directory.')
  }
  console.log(JSON.stringify(await releaseFaces(Deno.args[0])))
}
