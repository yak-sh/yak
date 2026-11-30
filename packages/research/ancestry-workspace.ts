import { APP_SHELL_CSS } from '@yaks/platform/app-starter'

let legacyMap = /<a class="Ancestry_MapLink"[^>]*>Map<\/a>/
let tab = '<button data-tab="map">Map</button>'
let stylesheet = '<link rel="stylesheet" href="./family-map.css">'
let yearControl = `
<div class="family-year">
  <label for="family-year">Year <output id="family-year-label">All years</output></label>
  <input type="range" id="family-year">
  <input type="number" id="family-year-exact" aria-label="Enter year" min="1000" max="9999">
  <button type="button" id="family-all-years">All years</button>
  <button type="button" id="family-play" data-workspace-view="map" hidden>Play</button>
</div>`
let mapControls = `
<div data-workspace-view="map" hidden>
  <h3>Map settings</h3>
  <label class="setting-line">Events <select id="map-layer"></select></label>
  <label class="setting-line">People <select id="map-people"><option value="">Everyone</option><option value="person">Selected person</option><option value="line">Selected person and ancestors</option></select></label>
  <label class="setting-line" id="map-scan-label" hidden>Historical map <select id="map-scan"></select></label>
  <label class="setting-line" id="map-opacity-label" hidden>Opacity <input type="range" id="map-opacity" min="0" max="100" value="65"></label>
  <a id="map-scan-source" hidden>Map source record</a>
</div>`
let places = `
<details class="tree-menu" id="map-places" data-workspace-view="map" hidden>
  <summary aria-label="Family places" title="Family places">
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>
  </summary>
  <div class="tree-pop help-pop" id="map-place-detail"></div>
</details>`

let at = (
  source: string,
  anchor: string | RegExp,
  to: string | ((match: string) => string),
) => {
  let match = typeof anchor === 'string' ? anchor : source.match(anchor)?.[0]
  if (!match || !source.includes(match)) {
    throw Error('Ancestry workspace could not find ' + anchor)
  }
  return source.replace(match, () => typeof to === 'string' ? to : to(match))
}

export let workspacePage = (page: string) => {
  if (!/<link[^>]*\brel=["']icon["']/.test(page)) {
    page = at(page, '</head>', '<link rel="icon" href="./icon.svg"></head>')
  }
  if (page.includes('id="maphost"')) return page
  page = at(
    page,
    '</head>',
    `<link rel="stylesheet" href="https://yaks.app${APP_SHELL_CSS}">${stylesheet}</head>`,
  )
  page = at(page, '<body>', '<body class="AppShell Ancestry">')
  page = at(page, '<header>', '<header class="AppShell_Bar">')
  page = at(page, '<main>', '<main class="AppShell_Main">')
  page = page.replace(legacyMap, '').replace(tab, '')
  page = at(
    page,
    '<button data-tab="tree" class="active">Tree</button>',
    (tree) => tree + tab,
  )
  page = at(
    page,
    '<div class="tree-bar">',
    '<div class="tree-bar AppShell_Float">',
  )
  page = at(
    page,
    '<div class="segments"><button id="connected"',
    '<div class="segments" data-workspace-view="tree"><button id="connected"',
  )
  page = at(
    page,
    '<select id="compact-view"',
    '<select id="compact-view" data-workspace-view="tree"',
  )
  let wheel = page.match(
    /<label class="setting-line">Wheel <select id="wheel-mode".*?<\/label>/,
  )?.[0]
  if (!wheel) {
    throw Error('Ancestry workspace could not find the wheel settings')
  }
  page = at(page, wheel, '')
  page = at(
    page,
    '<div class="tree-pop settings-pop"><h3>',
    '<div class="tree-pop settings-pop"><div data-workspace-view="tree"><h3>',
  )
  page = at(page, '<div class="tree-pop settings-pop">', (pop) => pop + wheel)
  page = at(
    page,
    'Collapse added branches</button></div></div></details>',
    'Collapse added branches</button></div></div>' + mapControls +
      '</div></details>',
  )
  page = at(
    page,
    'class="workspace tree-stage"',
    'class="workspace tree-stage AppShell_Canvas"',
  )
  page = at(
    page,
    '<div id="treehost"></div>',
    '<div id="treehost" data-workspace-view="tree"></div>\n<div id="maphost" data-workspace-view="map" hidden></div>\n<p id="map-status" role="status" data-workspace-view="map" hidden></p>' +
      yearControl,
  )
  page = at(
    page,
    '<div class="canvas-dock">',
    '<div class="canvas-dock AppShell_Float AppShell_Float-bottom-start">',
  )
  page = at(
    page,
    '<div class="tree-pop help-pop"><h3>Tree help</h3>',
    '<div class="tree-pop help-pop"><div data-workspace-view="map" hidden><h3>Map help</h3><ul><li>Drag to pan. Pinch or use +/− to zoom.</li><li>Choose a pin or use Places to open its family records.</li></ul></div><div data-workspace-view="tree"><h3>Tree help</h3>',
  )
  return at(
    page,
    'id="treesummary"></div></div></details></div>',
    'id="treesummary"></div></div></div></details>' + places + '</div>',
  )
}

export let workspaceApp = (app: string) => {
  if (app.includes('const workspace=bindWorkspace')) return app
  app =
    "import {bindWorkspace,isWorkspace,routeYear} from './family-workspace.js';\n" +
    app
  app = at(app, "const tabs=['tree',", "const tabs=['tree','map',")
  app = at(
    app,
    'function changeTab(',
    `let year=null;
const workspace=bindWorkspace({
  root:$('#treepage'), db, parentsOf, wheel:()=>wheelControl.value,
  selectPerson:(id)=>{
    if(!person(id))return;
    selected=id;
    $('#map-places').open=false;
    setInspector(true,false);
    drawWorkspace();
    syncRoute();
  },
  setYear:(value)=>{
    if(value===year)return;
    year=value;
    if(tab==='map')drawWorkspace(true);
    else{workspace.update({tab,selected:selected||focus,year});markTreeYear();}
    syncRoute(true);
  },
});
const camera=()=>tab==='map'?workspace.camera():ctl;
const workspacePerson=()=>tab==='map'?selected||focus:focus;
function drawWorkspace(keepTree){
  workspace.update({tab,selected:selected||focus,year});
  if(tab==='tree')drawTree(keepTree);
  if(tab==='map'){
    if(document.activeElement!==$('#focus'))$('#focus').value=person(workspacePerson())?name(person(workspacePerson())):'';
    $('#myprofile').textContent=myId()?'Me: '+(person(myId())?.first||'Me'):'Set my profile';
    $('#relation-info').hidden=true;
    drawDetail();
  }
}
function changeTab(`,
  )
  app = at(
    app,
    "$('#'+v+'page').hidden=v!==t;",
    "if(v!=='map')$('#'+v+'page').hidden=v==='tree'?!isWorkspace(t):v!==t;",
  )
  app = at(app, "if(t==='tree')drawTree(keepTree);", 'drawWorkspace(keepTree);')
  app = at(
    app,
    "if(t==='tree'){if(focus)",
    "if(isWorkspace(t)){if(year!==null)q.set('year',String(year));if(focus)",
  )
  app = at(
    app,
    "const t=part;if(t==='tree'){",
    "const t=part;if(isWorkspace(t)){year=routeYear(q.get('year'));",
  )
  app = app.replaceAll(
    "recordFocus=t==='tree'?null:q.get('id')",
    "recordFocus=isWorkspace(t)?null:q.get('id')",
  )
  app = at(
    app,
    "if(!recordFocus||tab==='tree')return;",
    'if(!recordFocus||isWorkspace(tab))return;',
  )
  app = at(
    app,
    '});drawDetail();}\n\nfunction routeHash',
    '});markTreeYear();drawDetail();}\n\nfunction routeHash',
  )
  app = at(
    app,
    'function drawDetail(){',
    `function markTreeYear(){
  for(const card of $('#treehost').querySelectorAll('.tnode')){
    const born=routeYear(person(card.dataset.eid)?.born?.match(/\\b\\d{4}\\b/)?.[0]);
    card.classList.toggle('future-person',year!==null&&born!==null&&born>year);
  }
}
function drawDetail(){`,
  )
  app = at(
    app,
    "$('#focus').blur();changeTab('tree');",
    "$('#focus').blur();changeTab(isWorkspace(tab)?tab:'tree');",
  )
  app = at(
    app,
    "if(writeRoute&&tab==='tree')",
    "if(open&&tab==='map')$('#map-places').open=false;\n  if(writeRoute&&isWorkspace(tab))",
  )
  app = at(
    app,
    "const treeMenus=[$('#tree-settings'),$('#tree-help')]",
    "const treeMenus=[$('#tree-settings'),$('#tree-help'),$('#map-places')]",
  )
  app = at(
    app,
    "if(tab!=='tree')changeTab('tree');",
    "if(!isWorkspace(tab))changeTab('tree');",
  )
  app = at(
    app,
    "e.key==='Escape'&&tab==='tree'",
    "e.key==='Escape'&&isWorkspace(tab)",
  )
  app = app.replaceAll(
    "person(focus)?name(person(focus)):''",
    "person(workspacePerson())?name(person(workspacePerson())):''",
  )
  app = at(
    app,
    "$('#minus').onclick=()=>ctl?.zoom(.8);$('#plus').onclick=()=>ctl?.zoom(1.25);$('#fit').onclick=()=>ctl?.fit();$('#center').onclick=()=>ctl?.center(focus,1);",
    "$('#minus').onclick=()=>camera()?.zoom(.8);$('#plus').onclick=()=>camera()?.zoom(1.25);$('#fit').onclick=()=>camera()?.fit();$('#center').onclick=()=>camera()?.center(workspacePerson(),1);",
  )
  return app
}

export let workspaceTree = (tree: string) => {
  if (tree.includes('canvasGestures(')) return tree
  let start = tree.indexOf('  // A conventional wheel')
  let end = tree.indexOf('  let select =', start)
  if (start < 0 || end < 0) throw Error('Ancestry tree gestures have changed')
  return "import { canvasGestures } from './canvas-gestures.js'\n" +
    tree.slice(0, start) +
    `  canvasGestures(canvas, {
    embed, wheelMode, zoomAt,
    pinching: () => pts.size >= 2,
    panBy: (dx, dy) => { view.x += dx; view.y += dy; apply() },
  })

` + tree.slice(end)
}

export let personMenuPage = (page: string) =>
  page.includes('href="./menu.css"') ? page : at(
    page,
    '</head>',
    '<link rel="stylesheet" href="./menu.css"></head>',
  )

export let personMenuApp = (app: string) => {
  if (app.includes('import {personActions}')) return app
  app = "import {personActions} from './person-actions.js';\n" + app
  app = at(
    app,
    'function drawDetail(){if(!inspectorOpen)return;',
    [
      'const profileActions=personActions();',
      'function drawDetail(){if(!inspectorOpen)return;profileActions.clear();',
    ].join('\n'),
  )
  app = at(
    app,
    /out\+='<div class="actions profile-actions">'[^\n]+?\+'<\/div>'\+(?=(?:historyProfile\(p\.research_person_link\)\+)?factEvidence\.section\(p\))/,
    'out+=',
  )
  app = at(
    app,
    "+'</p></div></div>'+'<p>'+E(p.doc.body||'')",
    '+\'</p></div></div><div class="actions profile-actions" id="profile-actions"></div><p>\'+E(p.doc.body||\'\')',
  )
  app = at(
    app,
    "$('#detail').innerHTML=out;}",
    `$('#detail').innerHTML=out;
  const self=myId();
  profileActions.show($('#profile-actions'),{
    id:p.eid,self,mine:self===p.eid,writable:!!account?.writes,
    permalink:personHref(p.eid),ancestors:personHref(p.eid,'anc'),
  });
}`,
  )
  app = at(app, /^function personPermalink.*\n/m, '')
  app = at(
    app,
    'inspectorOpen=open;',
    'inspectorOpen=open;\n  if(!open)profileActions.clear();',
  )
  app = at(
    app,
    'function drawWorkspace(keepTree){',
    'function drawWorkspace(keepTree){\n  if(!isWorkspace(tab))profileActions.clear();',
  )
  app = at(
    app,
    "e.key==='Escape'&&isWorkspace(tab)",
    "e.key==='Escape'&&isWorkspace(tab)&&!e.target.closest('#person-actions-menu')",
  )
  app = at(
    app,
    "type==='rel'||type==='reledit'",
    "['rel','reledit','addparent','addspouse'].includes(type)",
  )
  app = at(
    app,
    "const r=db.relations.find(r=>r.eid===id);dialog(r?'Edit relationship':'Add relationship',",
    `const r=db.relations.find(r=>r.eid===id);
const parent=type==='addparent',spouse=type==='addspouse';
const links=opts(), choose=[['','Choose a person'],...links];
dialog(r?'Edit relationship':parent?'Add parent':spouse?'Add spouse':'Add relationship',`,
  )
  app = at(
    app,
    "['from','Person',opts(),r?.from||id||focus]",
    "['from',parent?'Parent':'Person',parent?choose:links,r?.from||(parent?'':id||focus)]",
  )
  app = at(
    app,
    "r?.kind||'parent'],['to','Other person',opts(),r?.to||db.people.find(p=>p.eid!==id)?.eid]",
    "r?.kind||(spouse?'spouse':'parent')],['to',parent?'Child':spouse?'Spouse':'Other person',spouse?choose:links,r?.to||(parent?id:spouse?'':db.people.find(p=>p.eid!==id)?.eid)]",
  )
  return at(
    app,
    "if(v.from===v.to)throw Error('Choose two different people.');",
    "if(!v.from||!v.to||v.from===v.to)throw Error('Choose two different people.');",
  )
}
