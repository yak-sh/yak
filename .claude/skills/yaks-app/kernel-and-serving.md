# Kernel composition and request serving

A new apex door the `yak admin` tools call is listed in
packages/admin/forward.ts, and the root-owned forwarder that runs that file is
not replaced by `land` or a restart: reinstall it as packages/admin/README.md
says, or the tool answers `403 Choose a platform control door`.

## Where new work goes

A whole feature lives in the package that owns its idea, its effects included.
Splitting one into a pure half in a package and its routes, tools, store hooks
or binding calls in workers/yak is how workers/yak keeps growing. Each of those
has a door in the package:

- **A route** is the package's `./worker` facet, `routes(options, env)`, with
  the plugin added to `config.ts` `worker.plugins` (@yaks/workerd's README, "A
  Worker from a config"). A route in `kernel.ts` is old code.
- **A binding or secret** is a plugin option, `{"binding": NAME}` or
  `{"secret": NAME}`, read from the Worker's env when accessed. A package never
  needs workers/yak to reach Cloudflare for it.
- **A store's words, tools, effects and rules** are the package's `./vocab`,
  `./tools`, `./effects` and `./graph`, listed in that kind of store's plugin
  list: `directoryConfig` and `operatorConfig` in `config.ts`, `appConfig` in
  @yaks/platform/config. A `./tools` tool in the directory or app
  config is listed on the connector with no line in `tools.ts`
  (package-tools.ts `storedTools`).
- **Cloudflare's own half** belongs to @yaks/workerd (the Worker, its router),
  @yaks/durable-object (the object class and its alarm loop),
  @yaks/cloudflare-mail, @yaks/workers-ai or @yaks/cloudflare (the account API,
  deploys, analytics).
- **The hosting platform** (the directory, serving a release, platform tools,
  budgets and plans) is @yaks/platform's.
- **The Operator** is a persona and the session a person opened wearing it.
  @yaks/operator holds what is only a space's Operator's; its conversation is @yaks/session's, its schedules
  @yaks/wake's, its channels @yaks/mail's, @yaks/phone's and @yaks/notify's, its
  page's parts @yaks/ux's and each owner's `./ui`.

When what you are extending exists only in workers/yak (a `Store` hook in
graph.ts, a tool in tools.ts, a part of
operator-page.ts), move that part into the package first, or give the package
the door it lacks (M-39503), then build there. T-163653 lists the moves and the
package each area goes to; the move for your area is the one to do or to follow.

## The parts

- **The kernel Worker** (`workers/yak`). `index.ts` is the entry the runtime
  loads, composed by @yaks/workerd from `config.ts` `worker`; a new route is a
  package's `./worker` facet there. `kernel.ts` is the older router. What every request passes first is
  @yaks/serving's: `gateway` (isolation, the one catch, session renewal) and
  `hostnames` (custom domains), lent this Worker's pages and directory by
  `gate.ts` and `kernel.ts` `hosted`. Every route runs inside one catch that
  reports a failure (`unseen.ts` `fault`) and lets a deliberate no pass
  (`unseen.ts` `refusal`). A door with a catch-all of its own answers through
  `defects.ts` `refusing`: a refusal or a relayed answer keeps its status, and a
  failure raised there is reported and thrown on, never answered as a 4xx.
- **The front** (`front/`): yak-front holds the routes and answers what Site's
  cache holds (@yaks/serving/front and `kept-page`), so a request answered from the edge doesn't wait
  for the kernel to start: its upload is 11 KB against the kernel's 3.7 MB, and
  a hit through a service binding runs no code of the Worker behind it. It holds
  no secret and opens no store: everything else, and every failure of its own,
  goes to the kernel unchanged. So a module it imports reaches no graph stack;
  check the upload's size when you add one. A first-time visitor gets their
  instrument at the first door that uses one, not with a kept page.

- **A person's machine**: a space's tunnel (`tunnel.ts`) reaches its owner's
  machine. @yaks/operator/operator-machine `machineFor` connects a platform
  admin's Operator to their model providers. `@yaks/model/machine` holds model
  routing for both `machine` and `machine-only`.
- **Drawing**: yak-raster (`raster/`), the Worker behind RASTER, draws an app's
  icon.svg as the icon.png a home screen reads (@yaks/model/raster). It is its own
  Worker because resvg is 2.4 MB of WebAssembly, which every isolate of the
  kernel, each waking Store included, would compile on start.

- **Sandboxes**: yak-sandbox (`sandbox/`) holds the Workbench Durable Object
  (the SDK's Sandbox) and its container, which the kernel's WORKBENCH binding
  names, so the Sandbox SDK is compiled only by isolates that run one. A
  container's HTTPS to the platform comes back to the kernel's
  `SandboxOutbound`, which swaps its placeholder for its grant (`sandbox.ts`
  `swapped`), since only the kernel holds the secret.
- **Keys**: a key a space or app uses is a connection, kept in the directory's
  vault; an app is handed only a sentinel, swapped for the key on the way out
  (@yaks/serving/outbound). That whole corner is `secrets-and-connections`.

## Tests

Worker behavior is checked in Deno against in-memory kernels (`probe.ts`
`kernel`, or `fresh` for one test's own kernel). Shared kernels keep tests apart
through their own data. No workerd, server, process or network test runs here;
payment decisions use controlled responses at the payment interface. `testing`
has the selection and fixture details.
