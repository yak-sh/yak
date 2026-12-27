// What the connector answers before anyone has signed in (T-33030). Owner,
// 2026-09-03, setting up the ChatGPT connector: "i selected 'mixed auth',
// because i think we offer some tools if you haven't authed yet? or at least
// we should."
//
// So: an agent that has not signed in can learn what this platform is and how
// building here works — the same thing a person reads on the website. `about`
// says what yaks.app is in a paragraph, and the guide resources are the depth.
// Both are already world-readable over plain HTTP —
// https://yaks.app/docs.md and every docs/<slug>.md answer 200 to anybody —
// so this exposes nothing new; it puts the same words through the door the
// agent is already talking to, instead of making it open a browser.
//
// This file is the half of that surface with nothing to look up, and the seam
// is physical rather than a check: `answer` takes a method and its params —
// never a person, never a Ctx (tools.ts) — and all it holds is `Site`, the
// address it answers at. No store, no directory, no blob and no stream is in
// reach of it, so nothing here can forget to check who is asking. What it
// cannot answer it answers `null`, and ./connector-door.ts either serves that method off
// the anonymous door (anon.ts — the tools a stranger may call, which do read
// data: the gallery, and one public app at a time) or meets the caller with
// the 401 and its `WWW-Authenticate` challenge, the line an MCP client follows
// to find our authorization server. That challenge must stay exactly what it
// was for every protected method.
//
// And everything public is served signed in too: tools.ts lifts each `Says`
// into an ordinary tool and ./connector-door.ts's resources open with these `DOCS`, so the
// public surface is a subset of the full one by construction, never a second
// surface that could drift from it.
//
// One thing this surface may never say: yaks.app is declared to the plugin
// directories as an app that does not link to subscriptions or purchases, and
// this text is the part of it a stranger reads. No pricing, no plan, no
// upgrade, no billing link — not even "free to start", which names a paid
// tier by implying one. When there is something to sell, a ceiling that says
// "upgrade" inside a tool reply (usage.ts) is what would quietly contradict
// that declaration; here, before anyone has even signed in, is the last place
// it would belong.
import type { Security } from '@yaks/mcp'
import { servingText } from './guide-door.ts'
import { apex, type Host, hosted, spaceHost, url } from '@yaks/platform/host'

type Prompt = {
  name: string
  title: string
  description: string
  arguments: readonly unknown[]
  say: (a: Record<string, string>, made: null, env?: Host) => string
}
export type Words = {
  culture: string
  pages: readonly { slug: string; title: string; description: string }[]
  uriOf: (slug: string, site: Site) => string
  whole: (site: Site) => string
  ideas: Prompt
  connector: (site: Site) => unknown
  text: (path: string) => Promise<string | undefined>
}

// The whole world a public answer can see: the address it answers at, which
// the guide's own links are said in. Everything else in `Env` is a way to read
// somebody's data, and none of it is here.
export type Site = Pick<Host, 'APEX'>

// The versions this door speaks, newest first. A client asks for one in
// initialize; we answer with the same when we know it, else with ours, and
// the client decides whether it can live with that — echoing whatever was
// asked would claim a protocol we have never seen. It lives here because the
// public initialize answers before the door has a person, and the two
// negotiate identically.
let PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

export let spoken = (asked: unknown): string =>
  typeof asked == 'string' && PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0]

// A tool with nothing to look up: its whole answer to a caller who has not
// signed in is a text written here, the same words for every one of them; its
// code (support-tools.ts) says what a signed-in caller hears. What it says
// about itself is its declaration (vocab/support-tools.vocab.json), so the
// pre-auth list and the signed-in one cannot say different things about it.
//
// Saying one text and reading nothing is the only shape a tool can have before
// anyone has signed in, and it is what makes the public list safe to serve
// without knowing who is asking.
export type Says = {
  name: string
  text: string
}

export let NO_ARGS: { type: 'object'; properties: Record<string, never> } = {
  type: 'object' as const,
  properties: {},
}

// What yaks.app is, for an agent that has just met it: what gets made here
// and where it lives. Every caller of `about` is told this, signed in or not.
let what = (culture: string, env: Host = {}): string =>
  `yaks.app is a place to build, host and share web apps by asking for one.
Its name is yaks.app, lowercase with the .app, never "Yak". A yaks app
is an index.html and whatever files sit beside it — no build step needed,
though a site any tool builds serves as built too — served live at its own
address,
${
    spaceHost(env, 'yourname')
  }/<app>/. It opens on a phone, it keeps its data in a store
of its own, and it is a link the person can send to somebody.

${hosted(culture, env)}

People make what they would otherwise keep in a note or a spreadsheet (a
recipe box, a signup sheet, a tracker), and businesses sell through their apps.
The platform already has what a business needs, so design on it rather than
beside it: payments through Stripe (guide page selling), sign-in for its
customers (store), code that runs on the server (code), email from the app's own
address (mail), its own domain (domains), scheduled work such as reminders
(wakes), and uploads and photos (files). Read the guide before
designing any of these. An app is private until made readable by anyone with
the link or open for anyone to write to, and it can carry tools of its own.

Every app also has an address of its own, <space>.<app>@${
    apex(env)
  } — letters to
it land in the app's store, and the app writes from it. That is the app's
mailbox and never a person's own; mail asked about with no app named is their
mail account, which is somewhere else entirely.`

// `about` for someone who cannot do anything else yet: what yaks.app is, what
// this endpoint answers signed out, and where signing in happens — with the
// guide, which they can already read. A signed-in caller is told who they are
// instead (tools.ts), never these steps, which a model reads as its next one.
let about = (culture: string, env: Host = {}): Says => ({
  name: 'about',
  text: `${what(culture, env)}

Signed out, ${url(env, '/mcp?auth=mixed')} offers the tools below.
The default ${url(env, '/mcp')} and ${url(env, '/mcp?auth=required')} require
sign-in before initialization or listing tools. The guide is here to read:
${url(env, '/docs.md')} is the map, and a page per subject sits beside it.
app_published is what other people have published, browsable by word.
integration_list is the integration directory: the outside services a yaks app
can call, each with how to get its key.
graph_query, graph_show, graph_schema and search read one app you name, as
app: '<space>/<app>' or with separate space and app arguments. Its pages must
be readable by anyone with the link, as they are to a browser at that address.
These arguments are the call's whole scope
while there is nobody to have a reach. Signed in there is one, so the same
four take no app and no space at all — they answer every app you can reach at
once, and '.in=<space>/<app>' on the query line narrows that to one. A write
names none either: each component goes to the app that declares it. And
feedback reaches the people who run this place whether or not anybody has
signed in.

Making anything needs signing in: a space, an app, its files, a deploy, and
writing any app's data. Sign in at ${url(env, '/login')} — one email address
and a six-digit code, no password. That one line is also signing up: an
address nobody has used here yet becomes an account on the spot, with a space
of its own. Then the tools to build with become callable.`,
})

// What a tool declares about signing in, per tool. It is said out loud rather
// than left off, because a host reads a mixed-auth server one tool at a time —
// `securitySchemes` is the only place this door says which of its tools a
// stranger may call, and a tool that says nothing is a tool ChatGPT will not
// offer a sign-in button for (developers.openai.com/plugins/reference).
//
// `NOAUTH` is the half that needs nobody; `SIGNIN` is an access token from our
// own authorization server, for the one scope its metadata names (identity.ts
// `scopesSupported`), which is what everything else on the signed-in door
// declares. `EITHER` is the pair, and it is what an anonymous-capable tool
// says: it works with a token and without one, and the tool table is where a
// tool claims that (tools.ts, anon.ts `openly`).
export let NOAUTH: Security[] = [{ type: 'noauth' }]
export let SIGNIN: Security[] = [{ type: 'oauth2', scopes: ['graph'] }]
export let EITHER: Security[] = [...NOAUTH, ...SIGNIN]

// What a resource of this door's own is: a listing entry, whose `uri` is the
// address the web serves the same file at — a client may read it through this
// door or simply follow the link.
export type Doc = {
  uri: string
  name: string
  title: string
  description: string
  mimeType: string
}

// The guide is how an app is built here, and how its pages save and list
// through the client the kernel serves them (public/docs.md): the map,
// covering pretty much everything, briefly.
let guide = (words: Words, env: Host): Doc => ({
  uri: words.whole(env),
  name: 'building-an-app',
  title: 'Building a yaks app',
  description:
    'The map: what an app is, how its pages read and write its store ' +
    'through ./api/client.js, and a passage on every feature there is. ' +
    'Read it first; read a page below for the depth on one of them.',
  mimeType: 'text/markdown',
})

// And the pages that go deep, one per subject (guide.ts, T-32982). They are
// ordinary files under public/, so the address in the listing is the one the
// assets answer, and a person can follow it out of a chat.
let deep = (words: Words, env: Host): Doc[] =>
  words.pages.map((p) => ({
    uri: words.uriOf(p.slug, env),
    name: `guide-${p.slug}`,
    title: p.title,
    description: hosted(p.description, env),
    mimeType: 'text/markdown',
  }))

// The public resources: the guide and its pages, and nothing else. An app's
// own `ui://` view belongs to whoever can reach that app (./app-views.ts), so it
// is not here and cannot be read from here.
let docs = (
  words: Words,
  env: Host,
): Doc[] => [guide(words, env), ...deep(words, env)]

// One resource's text: the file the web serves at its address, said for the
// apex it is read at. The files are in the bundle (guide-text.ts, which gen.ts
// writes from public/), so the guide costs no wait: read back off the assets
// binding, one cold read held an Operator turn 9.5 s (bug d4d0dcc9). The
// module is imported on first use, so an isolate that never reads the guide
// never parses it.
let guideText = async (
  words: Words,
  site: Site,
  uri: string,
): Promise<string> => {
  let text = await words.text(new URL(uri).pathname)
  if (text == undefined) throw new Error(`the guide has no file at ${uri}`)
  return hosted(text, site)
}

// {@link guideText} for a tool, which may run in a host still on the last
// deploy's bundle: the serving kernel's file where ASSETS reaches it.
type Serving = Site & { ASSETS: Parameters<typeof servingText>[0] }
let servedGuideText = async (
  words: Words,
  env: Serving,
  uri: string,
): Promise<string> => {
  let live = await servingText(env.ASSETS, new URL(uri).pathname)
  return live == undefined ? guideText(words, env, uri) : hosted(live, env)
}

// The part of the pre-auth surface that looks nothing up: a result for a
// method answered out of this file's own words and the static assets, or null
// for everything else — the tools, which read data and are anon.ts's, and
// every other method, every other resource and every other prompt, which meet
// the challenge. Null is also the answer for a page that does not exist at
// all, so nothing here says whether an address is real.
let answer = async (
  words: Words,
  method: string,
  params: Record<string, unknown>,
  site: Site,
): Promise<unknown | null> => {
  let available = docs(words, site)
  if (method == 'initialize') {
    return {
      protocolVersion: spoken(params.protocolVersion),
      // Only what is public: tools, resources, and the one prompt that asks
      // for nothing to be built (`app-ideas`, T-34557) — all three promising
      // to say when they move, which is exactly what signing in does to them,
      // and the stream already announces (stream.ts `told`, T-33004). No
      // logging, which is a break in somebody's app. No `mcp-session-id` rides
      // this answer either: the id names a stream, and a stream belongs to a
      // person.
      capabilities: {
        tools: { listChanged: true },
        resources: { listChanged: true },
        prompts: { listChanged: true },
      },
      // The face, before signing in — the same one the signed-in door answers
      // (@yaks/site/crawlers connector, mcp.ts). It is what a directory reviewer and a
      // connector form both read first, so it must not wait on a grant.
      serverInfo: words.connector(site),
      // What a signed-in caller gets here is the whole recipe for building
      // (guide.ts instructions). Before signing in, that would be instructions
      // for tools this caller has not got, so the orientation is the one
      // thing that is true either way.
      instructions: about(words.culture, site).text,
    }
  }
  if (method == 'ping') return {}
  // The one prompt a stranger may pick (prompts.ts IDEAS): ideas for what to
  // make here, which costs no account — and the message it hands back says
  // where the account is for the moment one of them is wanted. Every other
  // prompt asks for something to be built or shared, so it stays a person's
  // own and meets the challenge; a name that is not this one answers null,
  // like a page that is not the guide.
  if (method == 'prompts/list') {
    return {
      prompts: [{
        name: words.ideas.name,
        title: words.ideas.title,
        description: words.ideas.description,
        arguments: words.ideas.arguments,
      }],
    }
  }
  if (method == 'prompts/get' && params.name == words.ideas.name) {
    return {
      description: words.ideas.description,
      messages: [{
        role: 'user',
        content: { type: 'text', text: words.ideas.say({}, null, site) },
      }],
    }
  }
  if (method == 'resources/list') return { resources: available }
  if (method == 'resources/read') {
    let want = available.find((d) => d.uri == params.uri)
    if (!want) return null
    return {
      contents: [{
        uri: want.uri,
        mimeType: want.mimeType,
        text: await guideText(words, site, want.uri),
      }],
    }
  }
  return null
}

export type Preauth = {
  what: (env?: Host) => string
  about: (env?: Host) => Says
  publics: (env?: Host) => Says[]
  docs: (env?: Host) => Doc[]
  guideText: (site: Site, uri: string) => Promise<string>
  servedGuideText: (site: Serving, uri: string) => Promise<string>
  answer: (
    method: string,
    params: Record<string, unknown>,
    site: Site,
  ) => Promise<unknown | null>
}

/** The signed-out connector's public text, resources, and protocol answers. */
export let preauth = (words: Words): Preauth => ({
  what: (env) => what(words.culture, env),
  about: (env) => about(words.culture, env),
  publics: (env) => [about(words.culture, env)],
  docs: (env = {}) => docs(words, env),
  guideText: (site, uri) => guideText(words, site, uri),
  servedGuideText: (site, uri) => servedGuideText(words, site, uri),
  answer: (method, params, site) => answer(words, method, params, site),
})
