// The site as entities: the page is a layout whose panes show its sections,
// each section is a doc, and each file the app serves is a file read in the
// site. The page draws itself from these, so changing one redraws it.
import type { Bundle } from '@yaks/graph'
import { fileOf } from '@yaks/file'
import { INSTALLER } from './install.ts'

/** The site: its title, and the layout its page is. */
export let SITE = '2caade2e-aa23-4fc5-bba3-af9eff4f64a1'
let ROOT = '90e19de2-e19c-4490-81cf-561edd349718'

/** The painted yak's widths: a phone's nav, the nav on a 2x screen, and the
 * footer's 30vw on a 2x screen. */
let WIDTHS = [320, 480, 880]

/** The painting's file at `width`, or one of its idle loops there: yak.webp,
 * yak-480.webp, yak-lick-880.webp. */
export let painted = (width = WIDTHS[0], loop?: string) =>
  `yak${loop ? `-${loop}` : ''}${width == WIDTHS[0] ? '' : `-${width}`}.webp`

/** The logo's drawn idle loops (idle.ts) and how long each plays, in ms. Each
 * starts and ends on the painting. */
export let IDLE: Record<string, number> = {
  blink: 1040,
  glance: 2870,
  ears: 1350,
  lick: 1550,
  snort: 1700,
  gust: 1850,
}

/** The painted yak's files, for an img's srcset. */
export let LOGO = WIDTHS.map((w) => `${painted(w)} ${w}w`).join(', ')

/** Every file the app serves, as `file{path, root}` read in the site.
 * package.json is not one: yaks.app keeps an app's manifest off the web
 * (workers/yak/files.ts `inside`), and neither is worker.ts, the app's
 * server source. */
export let FILES = [
  'index.html',
  'gouache.css',
  'derived.css',
  'paper.css',
  'Icon.css',
  'Button.css',
  'Copy.css',
  'Tabs.css',
  'style.css',
  'main.ts',
  'page.ts',
  'views.ts',
  'figure.ts',
  'yak.ts',
  'site.ts',
  'icon.png',
  ...[undefined, ...Object.keys(IDLE)].flatMap((loop) =>
    WIDTHS.map((w) => painted(w, loop))
  ),
  'og.jpg',
  'term.ts',
  'parts.ts',
  'bands.ts',
  'told.ts',
  'editor.ts',
  'doors.ts',
  'windows.ts',
  'turns.ts',
  'prose.ts',
  'shop.ts',
  'outbox.ts',
  'docs.ts',
  'install.ts',
  'packages.ts',
  'idle.ts',
  'signin.ts',
  'setup.ts',
  'blog.ts',
  '404.html',
]

/** A section: the view that draws it and what it says. A step's `sh` block
 * is what it types into the prompt, its `mcp` block what an agent calls, and
 * a `web` block what a page in the browser calls. */
type Section = {
  eid: string
  pane: string
  view: string
  title: string
  body: string
}

let sh = (...lines: string[]) => '```sh\n' + lines.join('\n') + '\n```'
let mcp = (...lines: string[]) => '```mcp\n' + lines.join('\n') + '\n```'
let web = (...lines: string[]) => '```web\n' + lines.join('\n') + '\n```'
/** The rules and effects a beat shows, by name. */
let declared = (...names: string[]) =>
  '```declared\n' + names.join('\n') + '\n```'
/** A beat that writes nothing: its window is the letter of this subject,
 * showing what happened to it at the mail service, one thing more than the
 * outbox beat about it before. */
let outbox = (subject: string) => '```outbox\n' + subject + '\n```'
/** A beat where you reply to the letter of this subject, in these words. */
let reply = (subject: string, words: string) =>
  '```reply\n' + subject + '\n' + words + '\n```'
/** A beat that starts a session wearing a persona, by its short id: its
 * window is what the session is given. */
let session = (persona: string) => '```session\n' + persona + '\n```'

export let INSTALL = 'npm install -g @yaks/cli'
export let ADD = 'npm install @yaks/doc @yaks/graph @yaks/ram @yaks/vocab'
export let SHELL = `curl -fsSL ${INSTALLER} | sh`
/** yak's own installer, asking jsr.io for the newest release, even one
 * published today: Deno otherwise keeps the release it found before. */
export let UPDATE =
  'deno run -A --minimum-dependency-age=0 --reload=jsr:@yaks/cli jsr:@yaks/cli/install'

/** The question the rules band's agent asks you, which is also its letter's
 * subject. */
const ASKED = 'Which payments key should the build use?'

/** A part's body: what its heading says beside it, a rule, then what it
 * holds. A `###` heading in what it holds starts a numbered item. */
let part = (head: string, ...held: string[]) =>
  [head, '---', ...held].join('\n\n')
/** A file's code, with its name. */
let code = (name: string, ...lines: string[]) =>
  '```ts ' + name + '\n' + lines.join('\n') + '\n```'
/** Where the page lists every @yaks package: each one's name and what it
 * does, as JSR has them from the package itself (packages.ts). */
let packages = () => '```packages\njsr.io/@yaks\n```'

export let HERO = '6f166202-b881-400d-84c7-dd8620dc7826'
/** The section that opens the walk through the graph, beside its drawing. */
export let LEDE = 'c41d7a2e-58b3-4f0e-9a6c-2e7b1d9f4a38'
let INSTALL_PART = 'd15f7ff7-ada4-4202-9874-f523e797d35a'
let OWN = '9b2e4c71-6d8a-4f35-b1e0-3a7c5d2f8e64'
let PACKAGES = '3e7b9c21-6a4d-4c85-b0f2-9d18e5a4c3b7'
export let SELF = '525ab3f6-bdc3-48a6-b2f3-e88fa2d06a1b'
let YAKS_APP = 'a3c9e1f4-7b2d-4e68-9f05-1d8b6c4a2e93'
let SETUP = 'e8b1d4a7-3c6f-4e29-b5d0-7a2c9f1e6b43'

export let SECTIONS: Section[] = [
  {
    eid: HERO,
    pane: '68496d50-1f05-4653-a937-2bd2f96455c9',
    view: 'Hero',
    title: 'The yak CLI and the @yaks packages',
    body: [
      'Run `yak` to manage tasks, query your local graph and share it with agents over MCP. Build the same graph into your own app with the `@yaks` TypeScript packages.',
      'Try [MSP430 Time Machine](https://jeff.yaks.app/msp430/), a microcontroller simulator, or [take the tour](https://jeff.yaks.app/msp430/demos/tour).',
    ].join('\n\n'),
  },
  {
    eid: INSTALL_PART,
    pane: '156e61d0-9281-41ac-a1b3-19aa77f1c2be',
    view: 'Part',
    title: 'Install the yak CLI',
    body: part(
      'Use Node.js 22 or later on macOS or Linux (glibc 2.38 or later), on x64 or Arm64. The npm package includes Deno and SQLite. The first run of `yak` downloads the CLI and its plugins from JSR.',
      '### Install with npm',
      sh(INSTALL),
      'Or use pnpm with its global bin directory on your PATH.',
      sh('pnpm add -g @yaks/cli'),
      'pnpm normally picks a release at least a day old. To install a release published today, append its version to `@yaks/cli`.',
      '### Check the installation',
      sh('yak help'),
      'Run `yak init` to create a local graph. You can also use the packages directly without installing the CLI.',
      '### Alternative for Deno users',
      'With [Deno](https://deno.com) 2.9.8 or later and a system SQLite library with JSONB support (3.45 or later), install directly from JSR. Make sure `~/.deno/bin` is on your PATH.',
      sh('deno run -A jsr:@yaks/cli/install'),
      'Deno normally selects a release at least a day old. To update a JSR installation to the latest release, run',
      sh(UPDATE),
      'The shell installer can also install Deno for you.',
      sh(SHELL),
    ),
  },
  {
    eid: PACKAGES,
    pane: '7a2d5e8f-1c4b-4e93-a6d0-2f8b9c7e1d45',
    view: 'Part',
    title: 'Add @yaks packages to a project',
    body: part(
      '`@yaks/graph` applies changes and answers queries. `@yaks/doc` defines the `doc{title, body}` component and `@yaks/vocab` loads its definition. Choose `@yaks/ram` for in-memory storage or `@yaks/sqlite` for a local database. The CLI combines these packages with plugins such as `@yaks/task`.',
      '### Install from npm',
      sh(ADD),
      'Or use pnpm.',
      sh('pnpm add @yaks/doc @yaks/graph @yaks/ram @yaks/vocab'),
      'For a Deno project, use JSR instead.',
      sh(
        'deno add jsr:@yaks/doc jsr:@yaks/graph jsr:@yaks/ram jsr:@yaks/vocab',
      ),
      '### Store and query a document',
      'Save this example as `main.mjs`. It creates an in-memory graph, writes a document and reads it back by title.',
      code(
        'main.mjs',
        "import { docDoc } from '@yaks/doc'",
        "import { graph } from '@yaks/graph'",
        "import { ram } from '@yaks/ram'",
        "import { loadVocab } from '@yaks/vocab'",
        '',
        'let vocab = loadVocab([docDoc])',
        'let g = graph({ storage: ram(vocab), vocab })',
        'await g.apply([{',
        '  entity: { eid: crypto.randomUUID() },',
        "  doc: { title: 'Getting started', body: 'A document stored as components.' },",
        '}])',
        `console.log(await g.read('.doc.title="Getting started"'))`,
      ),
      'Run `node main.mjs` with Node.js 22 or later, or `deno run main.mjs` with Deno. The result is an array with one document titled **Getting started**.',
      '### Package reference',
      'Read [how the packages fit together](blog/yaks-packages) or browse the [package index](https://github.com/yak-sh/yak/blob/main/packages/README.md) for individual READMEs.',
      packages(),
    ),
  },
  {
    eid: '8d0c64a5-4f1e-4b8e-9a51-0c3e2f6a7b19',
    pane: 'c2f4e0a1-3b6d-4f7e-8a90-5d1c2b3e4f60',
    view: 'Part',
    title: 'yak is a command line for the tools your graph declares.',
    body: part(
      'A config names a SQLite file and a list of plugins. The CLI turns the tools those plugins declare into commands. For example, `@yaks/task` provides `yak task list`. With `yak serve`, agents can call tools over the Model Context Protocol (MCP).',
      [
        "- **Every tool is a command.** Its arguments and help come from the tool's input schema, so a new tool needs no new release of yak.",
        '- **No server needed.** A command opens the graph in its own process, runs one tool and exits.',
        '- **Every call is recorded.** A call from you and a call from an agent go through the same checks, rules and effects, and each is kept in the graph.',
        '- **`yak serve` answers HTTP.** The browse app at `/`, the tools for agents at `/mcp`, and `/query` and `/apply` for programs, on this machine only.',
        '- **Your agents join it.** `yak hooks install` makes each Claude Code session an entity in the graph, told the tasks it holds when it starts. Any MCP client can call the tools at `/mcp`.',
        '- **Other graphs too.** `--config` opens the graph another config names, and `--host` calls the graph on another machine.',
      ].join('\n'),
    ),
  },
  {
    eid: OWN,
    pane: '2a6f9d4e-8b13-4c70-95e2-7d1c3b8a6f05',
    view: 'Part',
    title: 'Run your own graph on your own machine.',
    body: part(
      '`yak` keeps a graph of its own in a SQLite file, with no account anywhere. Use `--host yaks.app` to target your hosted space explicitly.',
      '### Start your graph',
      sh('yak init'),
      "It writes `~/.yak/yak.json`, with the graph's SQLite file beside it, and never replaces a config that is already there.",
      '### Add a task, and list them',
      sh("yak task new 'Add the sign-up page'", 'yak task list'),
      '### Browse it in a terminal',
      sh('yak browse', 'yak browse T-2'),
      "Use the task number from `yak task list` in place of `T-2`. This opens [@yaks/browse](https://github.com/yak-sh/yak/tree/main/packages/browse) on your graph in this terminal: your tasks at home, and with an id, that entity's page.",
      '### Open it in a browser',
      sh('yak serve'),
      'Serves the graph at `http://127.0.0.1:8787`, on this machine only, until you stop it: the same app at `/` to read and edit it, `/mcp` for agents and `/query` for programs.',
      '### Bring your agents',
      sh('yak hooks install'),
      "Each Claude Code session becomes a session entity in the graph. Any MCP client can call the graph's tools at `http://127.0.0.1:8787/mcp`.",
    ),
  },
  {
    eid: YAKS_APP,
    pane: '0b6f3e2a-8d41-4c57-9a1e-6c2d7f9b3a84',
    view: 'Part',
    title: 'Connect to yaks.app',
    body: part(
      'yaks.app builds, hosts and shares web apps. Signing in gives you a space there: your apps, at addresses like `yourname.yaks.app/notes`, and everything your agents need to keep working on them.',
      [
        '- **Tasks, goals and memories.** `yak task`, `yak goal` and `yak memory` read and write the ones kept in your space, and so does every agent you connect, so what one session learns the next one knows.',
        '- **Sessions.** Each session `yak start` runs on your machine keeps its transcript and its report in the space, beside the task it worked on.',
        '- **Your own subscription.** The agents run on your machine with your own Claude or Codex sign-in. yaks.app never asks for it.',
        "- **Apps and their history.** Every release is a commit in your space's Git repository, with its message as the release note, and any release can be rolled back.",
        '- **Errors.** A failure a visitor hits in one of your apps is kept for you, and `yak app_errors` lists them.',
        '- **Sandboxes.** `yak sandbox_shell` runs commands in a private Linux container in your space, for a build or tests.',
      ].join('\n'),
      '### Start it in your project',
      'In a Git checkout on macOS or Linux, with Claude Code or Codex installed, run',
      sh('yak start'),
      "It opens yaks.app in your browser to sign in, and the terminal carries on once you have. It adds yaks.app's tools to the `claude` and `codex` it finds, as the MCP server `yaks`. Then it keeps a runner going on this machine, which runs the sessions your space asks of it with your own Claude or Codex, each in a worktree of this checkout.",
      '### Hand your agent a task',
      sh(
        "yak --host yaks.app task new 'Add a sign-up page'",
        "yak --host yaks.app session spawn T-1 --provider 'claude on my-laptop'",
      ),
      'Replace `T-1` with the returned task number and `my-laptop` with your machine name. The task is kept in your space on yaks.app, and the session runs on your machine. Its transcript and its report go back to the space, where every later session can read them.',
      '### Put an app online',
      sh(
        'yak app_new --slug notes --title Notes',
        'yak app_files --app notes --path index.html --content @index.html',
        'yak app_deploy --app notes',
      ),
      'With an `index.html` in this folder, these make the app, write that file as its page, and put it online at `yourname.yaks.app/notes`. Your agent calls the same tools.',
      '### Or push it with Git',
      sh(
        'git clone https://yourname.yaks.app/.git my-space',
        'cd my-space',
        '# Edit files under apps/<slug>/ and commit your changes.',
        'git push origin HEAD:main',
      ),
      'Replace `yourname` with your space name. Your space is a Git repository with each app under `apps/<slug>/`, and a push to `main` releases the apps it changes. `yak` hands Git a short-lived sign-in when it asks.',
      '### See what broke',
      sh('yak app_errors --app notes'),
      "Lists the failures your app's visitors hit, for you or your agent to fix.",
      '### Connect an agent yourself',
      sh(
        'yak auth yaks.app',
        'claude mcp add --transport http --scope user yaks https://yaks.app/mcp',
        'codex mcp add yaks --url https://yaks.app/mcp',
      ),
      '`yak start` adds the server to both for you. Where you only want the tools, `yak auth yaks.app` signs this terminal in, and each agent signs in on its own: `/mcp` in Claude Code, then **Authenticate**, or `codex mcp login yaks`. [The setup page for each agent](https://yaks.app/agent.md) has the steps for Cursor, VS Code, Claude and ChatGPT too.',
    ),
  },
  {
    eid: SETUP,
    pane: '4f7c2a9e-1b5d-4c83-a6e0-9d3b8f2c7a15',
    view: 'Setup',
    title: 'Or start with your email address, and yaks.app sets you up.',
    body: part(
      "Type your email address, and the Operator, yaks.app's assistant, writes to you. Its letter has a code and a link that signs you in. Reply to it, and the Operator sets you up: `yak` installed and signed in, yaks.app added to Claude or ChatGPT, and your first app online.",
      "This is the one thing on this page that sends anything from the tab. What you type becomes a bundle in the graph here and goes through `apply()` like every command in the walk through the graph below; its effect then posts your address to the same sign-in yaks.app's own page uses. Nothing more is sent until you reply.",
    ),
  },
  {
    eid: LEDE,
    pane: '5d0a3f8c-7e21-4b96-a4c3-1f8e2d6b9a70',
    view: 'Lede',
    title: 'Interactive graph walkthrough',
    body:
      "Your tasks, memories and sessions on yaks.app, and each app's data, are entities in a graph built from the open-source `@yaks` packages. Scroll to run each step in this tab and see what it adds to the graph.",
  },
  {
    eid: '35cd004b-ca47-4090-9d3c-285a1f8de275',
    pane: 'eea2335c-b3d2-40ae-8ab4-a166ec45f33b',
    view: 'Step',
    title: 'Everything in the graph is an entity.',
    body: [
      "This demo keeps the graph in memory in your tab. The CLI uses a local SQLite file. Everything in it is an **entity**: an id, its **eid**, and the components it carries. A **component** is one named set of properties, written `name{property, …}`: `doc{title, body}` holds text, and `task{}`, a component with no properties, makes an entity a piece of work. An entity has no type of its own; its components make it what it is. This page brings in yak's ideas one at a time, and each comes with an example: a business you start, whose product your agents build. The tasks, letters and memories in the example are not ideas of yak itself. Each is a set of components that one of the `@yaks` packages declares. In the example, `task new` writes an entity with `doc{title}` and `task{}`, and the graph gives it a short number for people to type, T-1.",
      sh(
        '# A task for an agent: the sign-up page',
        "yak task new 'Add the sign-up page'",
      ),
    ].join('\n\n'),
  },
  {
    eid: '599e735a-c838-49d8-9299-bbc8d005d047',
    pane: '329d0f98-94c8-455e-bb62-08fe643e1e27',
    view: 'Step',
    title: 'An edge is an entity too.',
    body: [
      "An **edge** is an entity that ties one entity to another. It carries `edge{from, to}`, and a second component beside it says what the tie means. In the example, some work only a person can do, such as signing up with a payment processor, so that task is assigned to you, the graph's first person, U-1. `--requires` writes an edge with `requires{}`: the checkout requires the sign-up.",
      sh(
        '# A task only you can do, assigned to you',
        "yak task new 'Sign up for payments' --assignee U-1",
        '# The checkout, for an agent to build',
        "yak task new 'Build the checkout'",
        '# An edge: the checkout requires the payments sign-up',
        'yak task update T-3 --requires T-2',
      ),
    ].join('\n\n'),
  },
  {
    eid: 'b0bc4ecf-d1a1-4beb-87a4-b13205a7a679',
    pane: 'd82ec80a-577a-401c-8787-934b8edf4196',
    view: 'Step',
    title: 'Your agent calls the same tools.',
    body: [
      "A **tool** is a named operation on the graph, declared by a package. Every tool is a `yak` command, and also an MCP tool, which an agent calls over the Model Context Protocol at `/mcp` once `yak serve` runs. A write records who made it, so an agent's writes carry its own id. In the example, an agent finishes the sign-up page, says so in a comment on the task, and marks the task done.",
      mcp(
        '# The agent says what it did, on the task',
        'comment_new {"target": "T-1", "body": "The sign-up page is up at /signup, with tests."}',
        '# Then marks the task done',
        'task_update {"task": "T-1", "status": "done"}',
      ),
    ].join('\n\n'),
  },
  {
    eid: '52fba5d7-8abb-41cd-a743-ca88cca351ee',
    pane: '7001b339-96f5-4ad8-9e73-928e3163ab06',
    view: 'Step',
    title: 'One query finds them.',
    body: [
      "A **query** finds entities by their components: `.task.status=open` matches every entity carrying `task{}` that is still open (a task's status is worked out from the components it carries, such as `completed{}`), and `?doc` adds each one's `doc` to the answer. The same queries read the graph in the terminal, over MCP and in the browser. In the example, what's left is the payments sign-up only you can do, and the checkout that waits on it.",
      sh(
        '# Every open task, with its doc',
        "yak graph query '.task.status=open ?doc'",
      ),
    ].join('\n\n'),
  },
  {
    eid: SELF,
    pane: 'f8eb267e-b1df-4754-b6b8-7d7f25ddcd25',
    view: 'Step',
    title: 'This page is a graph.',
    body: [
      'Its sections, its files and each command you type are entities in the graph running in this tab, and the page draws itself from them. Change this section and it redraws. Reloading starts over.',
      sh(
        "# The page's own files, which are entities too",
        "yak graph query '.file ?file'",
        '# Retitle this section, and the page redraws it',
        `yak graph apply ${SELF} '.doc.title="This page is a graph you can change"'`,
      ),
    ].join('\n\n'),
  },
  {
    eid: '69f51fa0-442e-4bcc-b440-9665c93fec06',
    pane: 'd57ac900-730b-417c-8798-5cafc5c891d5',
    view: 'Stack',
    title: 'A write is a list of bundles, applied in one transaction.',
    body: [
      "A **bundle** is one entity's eid and the components to write on it, and a **write** is a list of bundles. Each package declares its components in a **vocabulary**, with the checks and rules that run on every write: a check refuses a write that breaks it. In the example, your agent writes you a letter: one bundle, its `doc` the words, `mail` the task it is about and `deliver` who it goes to.",
      "`apply()` takes the list through the phases below. As you scroll past each, it does its work on the letter: the short number T-2 becomes that task's eid, `$letter`, a name for an entity not yet written, is given a new eid, a rule fills in the sender, and after the commit an effect hands the letter to a mail service. The next section says what rules and effects are. The phases in the box are one transaction: the list is stored whole at commit, or not at all.",
      mcp(
        '# One bundle: a letter to you about T-2',
        'graph_apply {"bundles": [{"entity": {"eid": "$letter"}, "doc": {"title": "Can you sign up for payments?", "body": "The checkout can\'t be built until T-2 is done."}, "mail": {"target": "T-2"}, "deliver": {"to": "U-1"}}]}',
      ),
    ].join('\n\n'),
  },
  {
    eid: 'daf368d7-bfd4-4fe4-ae77-3545d58f4cd7',
    pane: 'e3705147-f576-424a-8ef2-6e0718ee0875',
    view: 'Doors',
    title: 'Every interface reaches the same graph.',
    body: [
      'The terminal, your agents over MCP and a page in the browser call the same tools on one graph. Scroll, and each makes its own change to the graph drawn above. `--host` points the same commands at another machine, or at yaks.app once you run `yak auth yaks.app`.',
      '### In the browser',
      'You opened the payment account today, and tick it off in the browse app `yak serve` draws at `/`.',
      web('task_update {"task": "T-2", "status": "done"}'),
      '### Over MCP',
      'The checkout no longer waits on anything, so your agent finishes it.',
      mcp('task_update {"task": "T-3", "status": "done"}'),
      '### In a terminal',
      'The tests fail on main, so you file the fix and give it to your agent, which wears the persona N-1 (personas come two sections on).',
      sh("yak task new 'Fix the failing build' --assignee N-1"),
    ].join('\n\n'),
  },
  {
    eid: '196d0ca4-ea4c-4126-861c-d7a93d646aed',
    pane: '30236dd0-a5d0-4615-9fbf-c0e24b224a5f',
    view: 'Rules',
    title: 'Rules change a write as it is made, and effects do what it leaves.',
    body: [
      "You don't write code that watches the graph. A **rule** is a query a vocabulary declares, and the graph runs it inside every write, whichever interface the write came through: what it matches, it changes before the write is stored, so nothing ever reads the graph without it. An **effect** is work a write leaves behind. The commit records it in the same transaction, so it can't be lost, and after the commit it runs on its own, tried again until it succeeds.",
      '### Your agent asks you',
      'Fixing the build, your agent needs an answer only you can give, and asks.',
      mcp(
        `decision_new {"question": "${ASKED}", "choices": [{"label": "The test key", "description": "The build never charges a card."}, {"label": "The live key", "description": "The build checks the live account."}], "recommended": "The test key", "assignee": "U-1"}`,
      ),
      '### Your inbox writes you a letter',
      'Your agent says the build requires your answer. A question that holds up work is one `@yaks/inbox` mails you: it writes you a letter whose text is the question, each choice with its line, and how to answer by replying.',
      mcp(
        'task_update {"task": "T-4", "requires": ["T-5"]}',
      ),
      '### An effect hands it to the mail service',
      '`@yaks/mail` declares an effect for every letter written: hand it to the mail service, and record what happened. The commit owed it, so it runs after the write, on its own.',
      declared('mail_post'),
      outbox(ASKED),
      '### The mail service is busy',
      "The mail service refuses the letter for now. That is the far end's answer: nothing in the graph or in the effect failed, and the letter is kept as it was written.",
      outbox(ASKED),
      '### The effect tries again on its own',
      'The effect waits as long as the mail service asked, then hands the letter over again. Nobody runs it again: the work it owes stays in the graph until it is done.',
      outbox(ASKED),
      '### The mail service takes it',
      'This time the mail service takes the letter, and the effect records that it was sent.',
      outbox(ASKED),
      '### You answer by replying',
      "You reply with the choice you want. `@yaks/inbox` reads the reply as a comment on the question and records your answer, and `@yaks/task`'s rule finishes the question in the same write.",
      declared('decision_answered'),
      reply(ASKED, 'The test key'),
    ].join('\n\n'),
  },
  {
    eid: '6b8ad916-987c-4ae0-933b-f9b32ba39a9d',
    pane: 'ce5827a4-c426-45f3-a720-d81c61ace6d0',
    view: 'Memory',
    title: 'What one agent learns, every agent after it knows.',
    body: [
      "A **session** is one agent's conversation, kept as an entity. What an agent knows is gone when its session ends, so what it learns is kept in the graph, by three more sets of components the packages declare. A **memory** marks words a person said, verbatim, where they said them. A **persona** is the instructions an agent wears: edges tie docs and memories to it, and every session that wears it starts with all of them, after the personas it is built on. A **topic** gathers what is known about one subject with edges the same way, and a session opened on a topic starts with all of it. In the example, you tell your agent why once, and every agent after it knows.",
      '### You say it once',
      'Answering the question, you say why.',
      web(
        'comment_new {"target": "T-5", "body": "Never put the live key in CI: it charges real cards."}',
      ),
      '### Your agent keeps your words',
      'It marks your comment as a memory, with a line of context. The words stay yours, where you wrote them, and `memory_recall` finds them again.',
      mcp(
        'memory_save {"on": "C-3", "context": "Which payments key the build uses"}',
      ),
      '### Its persona carries them',
      'It files the memory in the persona it wears.',
      mcp(
        'graph_apply {"q": "$filed .edge.from=N-1 .edge.to=C-3 .contains"}',
      ),
      '### The next agent starts with them',
      'A new session wearing the persona is given its text and everything it contains, so the next agent knows to keep the live key out of CI without being told.',
      session('N-1'),
    ].join('\n\n'),
  },
  {
    eid: 'f4a8c2d6-9b3e-4d71-8c05-6e2a1b9f7d38',
    pane: 'b9e1d3c7-5a2f-4b86-9e04-8c6d2a1f3e57',
    view: 'Block',
    title: 'yak.sh',
    body: [
      'The yak CLI and the @yaks packages',
      '- runs on: [Deno](https://deno.com)',
      '- hosts on: [yaks.app](https://yaks.app)',
      '- license: Apache-2.0',
      '- source: [github.com/yak-sh/yak](https://github.com/yak-sh/yak)',
      '- packages: [jsr.io/@yaks](https://jsr.io/@yaks)',
      '- for agents: [llms.txt](llms.txt), [setup.md](setup.md) and [this page as Markdown](index.md)',
    ].join('\n'),
  },
]

/** Where each part of the page is linked from: `#install` and the rest. */
export let ANCHORS: Record<string, string> = {
  '8d0c64a5-4f1e-4b8e-9a51-0c3e2f6a7b19': 'yak',
  [YAKS_APP]: 'yaks-app',
  [SETUP]: 'setup',
  [INSTALL_PART]: 'install',
  [LEDE]: 'graph',
  [OWN]: 'own-graph',
  [PACKAGES]: 'packages',
}

/** The page's own rows: the site, its layout, a pane per section in order,
 * and the sections. None takes a number, so the visitor's first task is T-1. */
export let seed = (): Bundle[] =>
  rows().map((b) => ({ ...b, entity: { ...b.entity, num: null } }))

let rows = (): Bundle[] => [
  {
    entity: { eid: SITE },
    doc: { title: 'yak.sh', body: SECTIONS[0].title },
    layout: { root: ROOT },
  },
  { entity: { eid: ROOT }, pane: { layout: SITE, dir: 'v' } },
  ...SECTIONS.flatMap((s, order) => [
    { entity: { eid: s.eid }, doc: { title: s.title, body: s.body } },
    {
      entity: { eid: s.pane },
      pane: { layout: SITE, parent: ROOT, order, content: s.eid, view: s.view },
    },
  ]),
]

// A binary file is not text, so it has no contents to keep, and reading it would
// only fetch its bytes on every visit.
let binary = (path: string) => /\.(png|jpg|webp)$/.test(path)

let file = (path: string) => ({
  entity: { eid: fileOf(SITE, path) },
  file: { path, root: SITE },
})

/** The files can be found before their contents arrive. */
export let fileList = () => FILES.map(file)

type Source = ReturnType<typeof file> & { content?: { body: string } }

/** The files, read with `fetch` from where the page is served: text keeps
 * its contents as `content{body}`, and a binary file is listed unread. */
export let files = async (
  fetch: (path: string) => Promise<Response>,
): Promise<Source[]> =>
  await Promise.all(FILES.map(async (path) => {
    let row = file(path)
    if (binary(path)) return row
    let res = await fetch(path).catch(() => null)
    if (!res?.ok) return row
    return { ...row, content: { body: await res.text() } }
  }))

/** A call as a block writes it: the tool's name, then its arguments as JSON. */
export let called = (line: string) => {
  let at = line.indexOf(' ')
  return { tool: line.slice(0, at), args: JSON.parse(line.slice(at + 1)) }
}

/** One command a section runs: typed at the prompt (`sh`) or called by the
 * agent (`mcp`), and the `# ` comment above it saying what it does. */
export type Command = { kind: 'sh' | 'mcp'; line: string; note?: string }

/** A command as the page prints it: the line typed, or the tool the agent
 * calls and its arguments. */
export let shown = (c: Command) => {
  if (c.kind == 'sh') return c.line
  let { tool, args } = called(c.line)
  return `${tool} ${JSON.stringify(args)}`
}

/** The commands a section's body runs, in order, each with its comment. */
export let scriptOf = (body: string): Command[] =>
  [...body.matchAll(/```(sh|mcp)\n([\s\S]*?)\n```/g)].flatMap((m) => {
    let kind = m[1] as Command['kind']
    let note: string | undefined
    return m[2].split('\n').flatMap((line): Command[] => {
      if (!line.trim()) return []
      if (line.startsWith('# ')) return (note = line.slice(2), [])
      let said = { kind, line, ...note ? { note } : {} }
      note = undefined
      return [said]
    })
  })

/** One turn of a band: its heading, what it says, the rules and effects it
 * shows by name, and the one line it runs: typed in a terminal (`sh`),
 * called by the agent over MCP (`mcp`) or by a page in the browser (`web`).
 * An `outbox` beat runs nothing; its line is the subject of the letter whose
 * tries it shows. A `session` beat starts a session wearing the persona its
 * line names. A `reply` beat's line is a letter's subject and the words you
 * reply to it with, a line each. */
export type Beat = {
  title: string
  prose: string
  kind: string
  line: string
  shows: string[]
}

// The blocks a section's body holds that the page acts on, not prints.
const BLOCK = /```(sh|mcp|web|outbox|session|reply|declared)\n([\s\S]*?)\n```/g

/** A band's body: what it says first, then each `###` beat. */
export let beatsOf = (body: string) => {
  let [head, ...rest] = body.split(/^### /m)
  let beats = rest.map((chunk): Beat => {
    let blocks = [...chunk.matchAll(BLOCK)]
    let run = blocks.find((m) => m[1] != 'declared')
    let [title, ...words] = chunk.replace(BLOCK, '').split('\n')
    return {
      title: title.trim(),
      prose: words.join('\n').trim(),
      kind: run?.[1] ?? 'sh',
      line: run?.[2] ?? '',
      shows: blocks.filter((m) => m[1] == 'declared')
        .flatMap((m) => m[2].split('\n')),
    }
  })
  return { head: head.trim(), beats }
}

/** A section's prose: its body without the blocks the page acts on. */
export let proseOf = (body: string) => body.replace(BLOCK, '').trim()
