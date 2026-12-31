## Tools of what a person or a space connected

Every tool outside an app is in one pool, each source named by an address:

- `mcp:<server>`: an MCP server the person connected in a space, with the tools
  they chose to offer. They add it on that space's connections page, or give its
  address to the space's Operator, which connects it and sends them the link to
  sign in. Whoever connects it chooses who the space's Operator uses it with:
  only them, or everyone it works with, through their sign-in or key, which only
  an owner of the space chooses. They switch each tool on or off there, and an
  agent can switch one off with `mcp_connect`'s `allow` but never on. A service
  can start with some tools off: **Robinhood** starts with only its agentic
  card's purchases and balance on. Left unchosen, a server they sign in to is
  theirs alone and one that takes a key is everyone's. An app calls it only
  where the person using the app allowed it. A server connected before servers
  had a space reaches its person in every space and at their own connector. The
  person's connector doesn't list a space's servers, but `commands` and
  `command` reach one when `app` is its `mcp:<server>` address. **X Ads** is on
  every space's connections page: its tools report on the campaigns of the
  person's X ads account and draft new ones. A call that starts a campaign or ad
  group, changes a running ad group or adds an ad to one can spend money, so it
  waits until the person who connected the account approves it with the space's
  Operator. An app's code, a script or a connector that makes that call is
  refused with `approval`. Drafts and paused ad groups change freely, and
  pausing never waits.
- `connection:<connection>`: a connection, whether its key was pasted, it signs
  in through a built-in integration or through Nango. Each offers `request`,
  which sends an HTTPS request to the hosts its integration names with the
  credential added as a bearer token, and an integration built into yaks.app
  offers its own tools beside it, such as Google Calendar's `calendar_events`.
  **Google Ads** (YouTube video ads included) offers `request` alone. Reports,
  paused drafts and pausing run at once. Any other call can spend money, so it
  waits until the person who connected the account approves it with the space's
  Operator; from an app, a script or a connector it is refused. Google starts a
  new campaign unless its `status` is `PAUSED`.
- `service:<service app>/<app>`: an app service they connected.

The person's Operator and agents list and call these with `commands` and
`command`, passing the address as `app`. An app's own code reaches the same
tools through its API, as the person using it, signed in. This page calls the
first connection its space connected the app to:

    let [hub] = await (await fetch('./api/commands?at=connection:')).json()
    let answer = await (await fetch('./api/command', {
      method: 'POST',
      body: JSON.stringify({
        at: hub.at,
        name: 'request',
        args: { url: 'https://api.github.com/user' },
      }),
    })).json()
    // answer.value: { status, headers, body }, the service's own answer

`at` names one source, or every source of a kind (`mcp:`, `connection:`).
`./api/commands?at=` answers a list, each with its `at`, `name`, `title`,
`description`, `readOnly` and `input` (JSON Schema). An app reaches two kinds of
source:

- **The connections its space connected it to**, with `connection_need` or
  `connection_attach` (Backend Code, API keys and connections). They reach it
  for the same callers as `./api/fetch`: someone with a role on the app, or app
  visitors where the integration allows visitor access and it is enabled.
  Account integrations are available only to app members. Each call counts on
  the app's link, and a link at its monthly cap refuses it with `access`.
- **What the person using it allowed it**: their MCP servers and their own
  connections. Nobody else who uses the app reaches what they connected. Until
  they allow a source, its list is empty and a call to it is refused with
  `access`: link them to `./api/allow?at=mcp:`, which opens their connections
  page asking them. They stop it there, and the next call is refused.

**The connector's tool list is fixed.** A directory such as OpenAI's takes a
snapshot of `tools/list` on the day a connector is submitted and serves that
snapshot from then on; only `tools/call` reaches the live server
(<https://developers.openai.com/plugins/deploy/app-review>). So this connector
lists the same tool names, in the same order, for every caller, signed in or
not. A tool name added by a deploy after the submission would never appear in
that snapshot. The `commands` and `command` tools let an app's own actions reach
an agent through a tool list that does not change.

**A yaks.app tool the client has not listed yet runs through `command`.** A
client keeps the list it read when it connected, so a tool or an argument added
since is missing from it. Pass `yaks.app` as `app`, the tool's name as `name`
and its arguments as `args`. The call is the tool's own, checked against its
current schema:

    command { app: 'yaks.app', name: 'app_transfer',
      args: { app: 'recipes', to: 'yournewspace' } }

`commands {app: 'yaks.app'}` lists the tools by name, and
`commands {app: 'yaks.app/app_transfer'}` says what one takes.

The deploy reports the command names it registered: the commands `vocab.json`
declares, in the order it declares them, and then the generated `add_` and
`find_` commands of each component. The run club app below declares `log_run`,
`leaderboard` and `since`, and its `jog` component generates `add_jog` and
`find_jog`:

    deployed yourname/runs v3: https://yourname.yaks.app/runs/
    commands: log_run, leaderboard, since, add_jog, find_jog

**A caller sees the commands of every app in every space they belong to.** A
`public` or `open` app in a space they do not belong to can be reached on the
web but not through a command: a command names its app by slug, and outside the
caller's spaces there is no space to resolve that slug in. Two apps in two of
the caller's spaces can have commands with the same name; both are listed, and a
call that names neither app is refused with the candidates:

    log_run is a command of club/runs and yourname/runs — say which app

A call to a name that no reachable app has is refused with the list of commands
that do exist, because each person's command list is different and no model can
know it in advance:

    no command add_run — your apps offer yourname/runs: log_run, leaderboard,
    since, add_jog, find_jog. commands lists them with their arguments.

`commands` groups them by app and prints one line per command: its arguments the
way `command` accepts them, each with its type (and its `description` in
parentheses, where it has one) and a `?` on an optional argument, then `reads`
or `writes`, then the command's description with the app's title and address
appended. A `query` command reads; an `apply` command writes. Its `app` argument
— a slug, or `<space>/<app>` where two spaces both have an app of that name —
asks for that app in full: its title and address, each component with its
properties and description, every available command with its arguments, and its
[NOTES.md](/docs/notes). An app with no commands still returns its components
and notes. Leave `app` out to list commands across every app you can reach. For
the run club app's whole `vocab.json` (the last section of this page) and the
recipe app above, the listing is (each line wrapped here; `commands` prints it
on one):

    ## yourname/runs
    log_run(who: string, miles: number, at?: string date-time) writes — Log a
      run for the club leaderboard — Run club, an app at yourname.yaks.app/runs/
    leaderboard() reads — Every run logged so far, with who logged it — Run
      club, an app at yourname.yaks.app/runs/
    since(since: string (a date, like 2026-09-01)) reads — Runs logged since a
      date — Run club, an app at yourname.yaks.app/runs/
    add_jog(title: string, body?: string, alias?: string, who?: string, miles?:
      number, at?: string date-time) writes — Add a jog to yourname/runs — Run
      club, an app at yourname.yaks.app/runs/
    find_jog(words?: string, who?: string, miles?: number, at?: string
      date-time, limit?: number) reads — Find jogs in yourname/runs. Words
      match the title and body; leave out any filter you do not have — Run
      club, an app at yourname.yaks.app/runs/

    ## yourname/recipes
    add_recipe(title: string, body?: string, alias?: string, serves?: number,
      cuisine?: string) writes — Add a recipe to yourname/recipes — Recipes, an
      app at yourname.yaks.app/recipes/
    find_recipe(words?: string, serves?: number, cuisine?: string, limit?:
      number) reads — Find recipes in yourname/recipes. Words match the title
      and body; leave out any filter you do not have — Recipes, an app at
      yourname.yaks.app/recipes/

    Run one with command(name, args) — and app too where two apps spell the
    same command.

The listing includes the app's title, because the slug is often not the name the
person uses for the app, and a model selects commands by their words. Its
`structuredContent` is
`{commands: [{at, name, title, description, readOnly, input, view?}]}` — `at` is
the app in the form `command` accepts, and `input` is the command's own JSON
Schema.

A deploy does not change any caller's tool list, and neither does joining a
space or trashing an app. Only a platform release changes the tool list, and
then an MCP client that has already listed the tools is told to list them again
(`notifications/tools/list_changed` on the `subscriptions/listen` or `GET`
stream it holds open, and a line on its next reply, which names the new tools
and says to call them through `command`). A client that holds no stream has only
that line. A deploy can change the view pages that commands' answers are
rendered in; those are MCP resources, and `notifications/resources/list_changed`
announces the change.
