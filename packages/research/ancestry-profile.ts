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

export let personProfilePage = (page: string) =>
  page.includes('href="./person-profile.css"') ? page : replace(
    page,
    '</head>',
    '<link rel="stylesheet" href="./person-profile.css"></head>',
  )

let profile = `const profileView=bindPersonView($('#detail'),profileActions);
const profileEditor=bindPersonFields($('#detail'),{
  read:(key,id)=>account?.writes?fieldSpec(person(selected||focus),db.events,key,id):null,
  save:async (spec,values)=>{
    const patch=await fieldPatch(spec,values,was);
    if(patch)await edit(patch).confirmed;
  },
  redraw:(key,id)=>{
    drawDetail();
    const fields=$('#detail').querySelectorAll('[data-profile-field]');
    [...fields].find(button=>button.dataset.profileField===key&&button.dataset.profileEvent===id&&!button.closest('details:not([open])'))?.focus({preventScroll:true});
  },
  report:showEditError,
});
let renderedPerson,renderedResearch;
const profileHref=(id,research,refocus)=>personDetailsHref(routeHash(),id,research,refocus);
function profileResearch(p,events){
  const notes=evidenceNotes(p);
  const sections=[
    factEvidence.section(p)+(notes?'<section class="fact-legacy" aria-label="Evidence notes"><h4>Evidence notes</h4><p>'+E(notes)+'</p></section>':''),
    relationshipSection(p),
    researchPersonSection(p),
    events.length?'<h4>Life event evidence</h4>'+events.map(e=>'<div class="entry"><b>'+E(e.kind)+'</b> <small>'+E(e.date)+'</small><p>'+E(e.place)+'</p>'+tag(e.certainty)+'<p>'+E(e.detail)+'</p><p class="meta">'+sourceLink(e.source)+'</p>'+(account?.writes?btn('eventedit',e.eid,'Edit event'):'')+'</div>').join(''):'',
    stories.personSection(p.eid),
    photoSection(p),
    documentSection(p),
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
  if(!p){profileView.show('Choose a person.',null,moved);return;}
  const self=myId(), writable=!!account?.writes;
  const markup=renderPersonProfile(p,{
    name,avatar,people:person,parentsOf,childrenOf,partnersOf,parentAssertion,marriageOf,decisionOf,
    relationshipPath,events:db.events,viewer:self,writable,research,escape:E,
    href:id=>profileHref(id,false,true),switchHref:profileHref(p.eid,!research),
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

let replaceProfile = (app: string, anchor: string) => {
  let start = app.indexOf(anchor)
  let end = app.indexOf('function openRelationshipReview', start)
  if (start < 0 || end < 0) throw Error('The Ancestry profile has changed.')
  return app.slice(0, start) + profile + '\n' + app.slice(end)
}

export let personProfileApp = (app: string) => {
  if (app.includes('const profileEditor=bindPersonFields(')) {
    let anchor = app.includes('const profileView=bindPersonView(')
      ? 'const profileView=bindPersonView('
      : 'const profileEditor=bindPersonFields('
    return viewLifecycle(replaceProfile(
      app.replace(
        /^import \{personDetailsHref,renderPersonProfile\} from '\.\/person-profile\.js';$/m,
        viewImport,
      ),
      anchor,
    ))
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
  return viewLifecycle(app)
}
