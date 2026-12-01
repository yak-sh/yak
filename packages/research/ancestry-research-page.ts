export let researchPage = (page: string): string =>
  page.replace(
    /<section id="researchpage" hidden><div class="sectionhead"><div><h2>Research & sources<\/h2><p>[^<]*<\/p><\/div>([\s\S]*?)<div id="researchlist"><\/div><div id="native-work-queue" hidden><\/div><\/section>/,
    '<section id="researchpage" hidden>' +
      '<h2>Research</h2><details id="research-archive"><summary>Research archive</summary>' +
      '<div class="sectionhead">$1<div id="researchlist"></div></details>' +
      '<div id="native-work-queue" hidden></div></section>',
  )

export let researchApp = (app: string): string =>
  app.replace(
    "$('#researchlist').innerHTML=pinned?leadCard(pinned):'';return;}let html='';",
    "$('#researchlist').innerHTML=pinned?'<div class=\"actions\">'+btn('leadedit',pinned.eid,'Edit research details')+'</div>':'';return;}" +
      "$('#research-archive').open=true;let html='';",
  ).replace(
    /function leadCard\(l\)\{[^\n]+\}\n/,
    '',
  )
