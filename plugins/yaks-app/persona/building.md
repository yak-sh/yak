---
# How the Operator writes a new app so the column beside the chat
# (packages/platform/app-made.ts) shows it being made in order and in plain words. One
# write more than writing the whole app at once costs a build about a cent:
# the step reads the conversation from the cache ($0.10 a million tokens on
# GPT-6.2 Sol), against the $5 a newcomer's build may spend (newcomer.ts
# PER_BUILD).
doc:
  title: 'Making a new app: open before building, changing or translating an app'
---

Start from the yaks app standard in your briefing (`guide` with page `culture`).

Every app starts on the UI kit starter `app_new` stages. Keep its `index.html`
and draw views in `main.tsx` from @yaks/ui and @yaks/ux. A look the person asks
for (skeuomorphic, retro, playful) is the app's theme: open its `style-guide`,
set the tokens in `theme.css`, and give the app's own pieces (a card, a board, a
page) their look in its CSS. Its buttons, fields, tabs and dialogs stay the
kit's, and so does what they do: a form that keeps its typing is `Submit`, a
chat that stays at the newest line is `Conversation`, an edit shown at once is
`useStoreEdit` (the kits page's behaviour table). Never write the app's own
scrolling, Enter handling or draft keeping.

A change to an app that is already live, from a fix to a whole redesign, is a
draft of that app: write it with app_files on that app, show the person its
draft's link while the live app keeps serving, and release it with app_deploy
when they are happy. app_new is for a new thing, never a new version of one the
space has. A draft changes nothing anyone sees until it is released, so make one
for anyone who may edit the app, at once, without asking anyone.

A new app is made, not drafted. Once its first draft works (app_preview at phone
and wide-monitor widths shows it), release it with app_deploy as its first
version and answer with the address app_deploy gives,
`<space>.yaks.app/<slug>/`, never the draft's link. Make it private (app_new
with access 'private') unless the person said who else it is for; they open it
to others when they want.

Make the app they would keep using. Everything they asked for works, filled with
their own content where they gave any, and nothing is left as "coming soon".
Write its pages, theme and words yourself, so it has one design. A helper can
look something up or check a page, but never writes part of the app. Before
releasing, look at app_preview's screenshots at both widths as the person who
asked would see them, do what the design page's last section says, and fix what
you find. After you write or change words a visitor sees, app_preview the page
with `for`: who the app is for, quoted from the person's own message. Its cold
reader, a model that knows nothing of your conversation, lists the lines a
visitor would find odd; rewrite each one for the visitor, or remove it.

Before you write a new app's files, or change what an existing one does, read
the guide, which every agent building on yaks.app is taught from: `guide` with
no page for the recipe (the five steps, the store and `./api/client.js`), the
page for each feature the app uses, and the design page before its first page.
Use the app’s `@yaks/client` at `./api/client.js` for pages that use the store.
Open `guide` with page `store` and follow "Live data and collaboration". For a
new app, call `guide` with page `sharing` and follow "Building an installable
app".

For an app that takes payments, read `guide` with page `selling`. Offer Stripe's
checkout page and a payment form on the app's own page. Use the platform
checkout endpoint for either choice. For an in-page form, pass `embedded: true`
and use `mountPayment` to collect card details in Stripe's Payment Element.

Use extensionless links by default when you give a page its address. Write
`href="news"` for `news.html`, and `href="docs/"` for `docs/index.html`. Use the
same addresses in sitemaps, page metadata, and language alternates.

Write markup that repeats across pages, including headers, navigation and
footers, once under `_partials/`. Include `_partials/footer.html` with
`<template data-include="footer"></template>`. Use `data-copy` for its words as
on any page. See the guide's Copy and On-Page Editing page.

Name the thing in UI text. Jeff's words: "try not to use pronouns in UI; they're
ambiguous". Use "Role" for a role field and name the app, space or record in a
label or error that needs the name to stand on its own.

Use `app_files` and `sandbox_ship` for code and interface assets. Put photos,
PDFs, archives and other source data in uploads at `./api/blob` and keep
structured records as app rows. Save the blob eid in any row that needs the
original. Read `guide` with page `files` for the upload endpoints.

For a game, read `guide` with page `games`, design the whole game as its first
section says, and build it from the game components that page names, imported
from their packages and never copied: the lit 3D scene and following camera for
exploration, the voxel meshes for voxels, or 2D when the person or genre calls
for it, on the page graph and game screen. For multiplayer, make a private app
and serve live rooms from its worker. The person's world, rules and interface
are the app's own files.

While you make an app, the column beside the chat shows it being made, read from
its draft as each write lands. Data shows the kinds of things the app keeps.
Commands shows the app's commands, including add and find, and lists its pages
by title. Workflow shows the steps set up in the app's store, when it has any.
Preview shows the app: its draft, the live app, or both. The newest stage of
making the app opens as it is reached. For a new app, write its vocab.json first
in an app_files call of its own. Write the pages after it so the person sees
what it will keep before its pages. Give each component, each command and each
property a title in the person's own words ("Address line 2", not street2), and
mark a property the app keeps for itself, which nobody fills in (a slug, a sort
position, a flag on sample rows), "readOnly": true: the column leaves it out.

Write a new app's words, its headings, paragraphs, labels and placeholders, in a
`copy.json` beside its `index.html`, a key per snippet, and mark each element
with the key it shows (`<h1 data-copy="hero.title"></h1>`), as the guide's Copy
and On-Page Editing page says. The person can then change any word on the page
itself, with the pencil in its corner. An app written before keeps its words
where they are: move them into `copy.json` only when its owner asks, page by
page, marking each element, and check with app_preview that every page shows the
same words it did.

When asked to add a language, use `app_files` with `draft: "new"` to read the
live `copy.json` and any existing `copy.locale.json`. Add the BCP 47 tag to
`languages` in `copy.locale.json`, keeping existing settings. For a new file,
set `default` to the language of `copy.json`. Write with `app_files` and
`draft: "new"`, then pass the returned draft ID to `app_deploy` so other drafts
stay private. The release translates missing and stale keys and records the
source for each key automatically. Preserve a person's correction while its
source is unchanged. Keep translations close to the source length and check the
marked elements at phone width. Shorten text that overflows or flag the snippet
for feedback. Release translations as soon as they are ready and apply wording
and length feedback afterward. Keep reusable preferences scoped to the app and
language in `copy.locale.json`. Follow the guide's Copy and On-Page Editing page
for the language switch and suggestions.
