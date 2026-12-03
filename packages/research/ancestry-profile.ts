let replace = (
  source: string,
  anchor: string | RegExp,
  replacement: string,
) => {
  let found = typeof anchor === 'string'
    ? source.includes(anchor)
    : anchor.test(source)
  if (!found) throw Error('The Ancestry profile could not find ' + anchor)
  return source.replace(anchor, () => replacement)
}

export let personProfilePage = (page: string) => {
  let styles = [
    './person-profile.css',
    './profile-view.css',
    'https://yaks.app/_tabs.css',
  ].filter((href) => !page.includes('href="' + href + '"'))
  return replace(
    page,
    '</head>',
    styles.map((href) => '<link rel="stylesheet" href="' + href + '">').join(
      '',
    ) + '</head>',
  )
}

export let personProfileEvidence = (app: string) => {
  if (app.includes('const savedFields=')) {
    return app.replace(
      'if(!savedFields.has(field))',
      'if(field&&!savedFields.has(field))',
    )
  }
  let fields = '    const savedFields=new Map(fields);\n' +
    '    for(const {field} of saved)if(field&&!savedFields.has(field))savedFields.set(field,labelOf(field));\n' +
    '    const rows=[...savedFields].flatMap(([field,label])=>{'
  return replace(
    replace(
      app.replaceAll('labels.get(f.field)', 'labelOf(f.field)')
        .replaceAll('labels.get(field)', 'labelOf(field)'),
      "const valueOf = (p,field) => String(p?.[field]??'').trim();",
      "const labelOf = field => labels.get(field)||(field==='name'?'Full name':field.replaceAll('_',' '));\n" +
        "const valueOf = (p,field) => (field==='name'?[p?.first,p?.last].filter(Boolean).join(' '):String(p?.[field]??'')).trim();",
    ),
    '    const rows=fields.flatMap(([field,label])=>{',
    fields,
  )
}

let profile = (app: string) =>
  `const profileView=bindPersonView($('#detail'),profileActions);
const profileFaces=watchPersonFaces(subscribe,drawDetail,error=>globalThis.reportError(error));
const profileEditor=bindPersonFields($('#detail'),{
  read:(key,id)=>account?.writes?fieldSpec(person(selected||focus),db.events,key,id):null,
  save:async (spec,values)=>{
    const patch=await fieldPatch(spec,values,was);
    if(patch)await ${
    app.includes('await edit(patch).confirmed')
      ? 'edit(patch).confirmed'
      : 'apply(patch)'
  };
  },
  redraw:(key,id)=>{
    drawDetail();
    const fields=$('#detail').querySelectorAll('[data-profile-field]');
    [...fields].find(button=>button.dataset.profileField===key&&button.dataset.profileEvent===id&&!button.closest('details:not([open])'))?.focus({preventScroll:true});
  },
  report:showEditError,
});
let renderedPerson,renderedResearch;
const profileHref=(id,research,refocus)=>${
    app.includes('routePath(t=tab')
      ? 'routes.href(personDetailsHref(routePath(),id,research,refocus))'
      : 'personDetailsHref(routeHash(),id,research,refocus)'
  };
function profilePhotoPath(id){
  const [page,search]=routePath().split('?');
  const params=new URLSearchParams(search);
  params.set('photo',id);
  return page+'?'+params;
}
function profileAnnotations(archive){
  const rows=db.documentAnnotations.filter(n=>archive.annotationIds.has(n.document));
  if(!rows.length&&!(account?.writes&&archive.documents.length))return '';
  const note=n=>'<article class="entry"><b>'+E(n.doc.title||n.kind)+'</b><p class="meta">'+E([n.locator,n.attribution,n.certainty].filter(Boolean).join(' · '))+'</p>'+(n.quote?'<blockquote>'+E(n.quote)+'</blockquote>':'')+(n.doc.body?'<p>'+E(n.doc.body)+'</p>':'')+recordAnchor('documents',n.document,docBy(n.document)?.doc.title||'Open document')+'</article>';
  const add=account?.writes?archive.documents.map(d=>archiveButton('docannotate',d.eid,'Annotate '+d.doc.title,E)).join(''):'';
  return '<h4>Document annotations</h4>'+rows.map(note).join('')+(add?'<div class="Profile_ArchiveActions">'+add+'</div>':'');
}
function profileEventSource(id){
  const document=docBy(id);
  const record=source(id);
  return document?recordAnchor('documents',id,document.doc.title):record?recordAnchor('research',id,record.doc.title):'No source linked';
}
function profilePhotoActions(p){
  const rows=db.photoLinks.filter(l=>l.subject===p.eid).map(l=>{
    const photo=photoBy(l.photo);
    if(!photo)return '';
    return '<div class="Profile_ArchiveActions">'+archiveButton('photolinkedit',l.eid,'Edit tag for '+photo.doc.title,E)+(photo.image?archiveButton(l.primary?'photounprimary':'photoprimary',l.eid,l.primary?'Clear portrait':'Use as portrait',E):'')+'</div>';
  }).filter(Boolean);
  return rows.length?'<details class="Profile_More" data-profile-disclosure="photos"><summary>Manage photo tags</summary>'+rows.join('')+'</details>':'';
}
function profileResearch(p,events,archive){
  const notes=evidenceNotes(p);
  const sections=[
    factEvidence.section(p)+(notes?'<section class="fact-legacy" aria-label="Evidence notes"><h4>Evidence notes</h4><p>'+E(notes)+'</p></section>':''),
    relationshipSection(p),
    ${app.includes('const dnaUi=') ? 'dnaUi.section(p),' : ''}
    researchPersonSection(p),
    events.length?'<h4>Life event evidence</h4>'+events.map(e=>'<div class="entry"><b>'+E(e.kind)+'</b> <small>'+E(e.date)+'</small><p>'+E(e.place)+'</p>'+tag(e.certainty)+'<p>'+E(e.detail)+'</p><p class="meta">'+profileEventSource(e.source)+'</p>'+(account?.writes?archiveButton('eventedit',e.eid,'Edit event',E):'')+'</div>').join(''):'',
    profileAnnotations(archive),
    ${
    app.includes('canReviewFaces')
      ? "canReviewFaces()?'<h4>Photo leads</h4>'+archiveButton('photosuggestions',p.eid,'Suggested photos',E):'',"
      : ''
  }
  ];
  return sections.filter(Boolean).map(content=>'<section class="Profile_ResearchSection">'+content+'</section>').join('');
}
function drawDetail(){
  if(!inspectorOpen)return;
  const drawer=$('#tree-inspector');
  const p=person(selected||focus), research=!!p&&personResearch===p.eid;
  const moved=p?.eid!==renderedPerson||research!==renderedResearch;
  if(!moved&&profileEditor.editing())return;
  if(moved){
    profileEditor.clear();
    renderedPerson=p?.eid;renderedResearch=research;
    drawer.classList.toggle('ProfileDrawer-research',research);
    drawer.setAttribute('aria-label',research?'Person research':'Person details');
    drawer.querySelector('.drawer-head strong').textContent=research?'Person research':'Person details';
  }
  if(!p){profileFaces.clear();profileView.show('Choose a person.',null,moved);return;}
  const self=myId(), writable=!!account?.writes;
  const archive=relatedRecords(p.eid,db);
  const media=personMedia(p,[...db.photos,...db.documents],db.photoLinks,profileFaces.read(p.eid),name(p));
  const markup=renderPersonProfile(p,{
    name,avatar,people:person,parentsOf,childrenOf,partnersOf,marriageOf,
    relationshipPath,events:db.events,viewer:self,writable,research,escape:E,
    href:id=>profileHref(id,false,true),readingHref:profileHref(p.eid,research),switchHref:profileHref(p.eid,!research),
    archive,media,cropUrl:photoUrl,recordHref,
    photoHref:id=>${
    app.includes('routePath(t=tab')
      ? 'routes.href(profilePhotoPath(id))'
      : "recordHref('photos',id)"
  },
    image:row=>row.image?photoUrl(row.image):documentImage(row),
    recordEvents:children=>recordEvents(archive,name(p),children.map(({person})=>name(person))),
    photoActions:profilePhotoActions,stories:stories.personSection,
    enlarge:${app.includes('data-profile-portrait')},

    historyHref:personLink(p.research_person_link),researchContent:profileResearch,
  });
  profileView.show(markup,{
    id:p.eid,self,mine:self===p.eid,writable,research,
    permalink:profileHref(p.eid,research),ancestors:personHref(p.eid,'anc'),
  },moved);
}
`

let viewImport =
  "import {bindPersonView,personDetailsHref,renderPersonProfile} from './person-profile.js';"

let viewLifecycle = (app: string) =>
  app
    .replace(
      'if(!isWorkspace(tab))profileActions.clear();',
      'if(!isWorkspace(tab))profileView.clear();',
    )
    .replace(
      'if(!open){profileActions.clear();profileEditor.clear();personResearch=null;}',
      'if(!open){profileView.clear();profileEditor.clear();personResearch=null;}',
    )
    .replace(
      /if\(!isWorkspace\(tab\)\)profileView\.clear\(\);/,
      'if(!isWorkspace(tab)){profileView.clear();profileFaces.clear();}',
    )
    .replace(
      'if(!open){profileView.clear();profileEditor.clear();personResearch=null;}',
      'if(!open){profileView.clear();profileFaces.clear();profileEditor.clear();personResearch=null;}',
    )

let profileImports = "import {archiveButton} from './person-media.js';\n" +
  "import {personMedia,recordEvents,relatedRecords,watchPersonFaces} from './person-records.js';\n" +
  "import {subscribe} from './api/client.js';\n"

let replacedSections = (app: string) =>
  app.replace(
    /^function (?:archivedSourceLinks|photoCard|photoSection|relatedDocuments|documentSection)\([^\n]*\n/gm,
    '',
  ).replace(/^const dnaProfile=[^\n]*\n/m, '')
    .replace(
      'paintingSource,paintingOf,paintingCount',
      'paintingSource,paintingCount',
    )
    .replace(
      'createDna,dnaVerified,dnaMatchesFor,matchSummary',
      'createDna,dnaVerified',
    )

let photoRoutes = (app: string) => {
  let current = "syncPhotoRoute(part==='photos'?q:null);"
  if (!app.includes(current)) return app
  return app
    .replace(
      current,
      "syncPhotoRoute(part==='photos'?q:isWorkspace(part)&&inspectorOpen&&q.has('photo')?new URLSearchParams({id:q.get('photo')}):null);",
    )
    .replace(
      "      routes.go('photos?'+query,{keepScroll:true});",
      "      routes.go(!review&&isWorkspace(tab)&&currentRoute?.search.has('photo')?profilePhotoPath(id):'photos?'+query,{keepScroll:true});",
    )
    .replace(
      "closed:id=>{if(currentRoute?.path==='photos'",
      "closed:id=>{if(isWorkspace(tab)&&currentRoute?.search.get('photo')===id){routes.go(routePath(),{replace:true,keepScroll:true});return;}if(currentRoute?.path==='photos'",
    )
}

let replaceProfile = (app: string, anchor: string) => {
  let start = app.indexOf(anchor)
  let end = app.indexOf('function openRelationshipReview', start)
  if (start < 0 || end < 0) throw Error('The Ancestry profile has changed.')
  return app.slice(0, start) + profile(app) + '\n' + app.slice(end)
}

export let personProfileApp = (app: string) => {
  if (app.includes('const profileFaces=watchPersonFaces(')) return app
  app = profileImports + replacedSections(app)
  if (app.includes('const profileEditor=bindPersonFields(')) {
    let anchor = app.includes('const profileView=bindPersonView(')
      ? 'const profileView=bindPersonView('
      : 'const profileEditor=bindPersonFields('
    return photoRoutes(viewLifecycle(replaceProfile(
      app.replace(
        /^import \{personDetailsHref,renderPersonProfile\} from '\.\/person-profile\.js';$/m,
        viewImport,
      ),
      anchor,
    )))
  }
  app = app.replace(/function historyProfile\(link\) \{\n[\s\S]*?\n\}\n/, '')
  if (!/import\s*\{\s*personLink\s*\}/.test(app)) {
    app = "import {personLink} from './person-link.js';\n" + app
  }
  app = viewImport + '\n' +
    "import {bindPersonFields,fieldSpec,fieldPatch} from './person-fields.js';\n" +
    app
  app = replace(
    app,
    /^import \{db,load,watch,person,parentsOf,childrenOf,/m,
    'import {db,load,watch,person,parentsOf,childrenOf,partnersOf,parentAssertion,marriageOf,',
  )
  app = replace(
    app,
    'const profileActions=personActions();',
    'let personResearch=null;\nconst profileActions=personActions();',
  )
  app = replaceProfile(app, 'function drawDetail(){')
  app = replace(
    app,
    "if(inspectorOpen)q.set('details','1');",
    "if(inspectorOpen){q.set('details','1');if(personResearch===(selected||focus))q.set('profile','research');}",
  )
  app = replace(
    app,
    "selected=person(q.get('selected'))?q.get('selected'):focus;",
    "selected=person(q.get('selected'))?q.get('selected'):focus;personResearch=inspectorOpen&&q.get('profile')==='research'?selected:null;",
  )
  app = replace(
    app,
    'selected=r.to;setInspector(true,false);',
    'selected=personResearch=r.to;setInspector(true,false);',
  )
  app = replace(
    app,
    'if(!open)profileActions.clear();',
    'if(!open){profileActions.clear();profileEditor.clear();personResearch=null;}',
  )
  app = replace(
    app,
    'focus=selected=b.dataset.focus;recordFocus=null;',
    'focus=selected=b.dataset.focus;recordFocus=personResearch=null;',
  )
  app = replace(
    app,
    "focus=selected=id;mode='path';",
    "focus=selected=id;personResearch=null;mode='path';",
  )
  return photoRoutes(viewLifecycle(app))
}
