---
name: yaks-app
description: >
  Use for yaks.app platform code (its packages and workers/yak), kernel Workers,
  stores, app vocab/rows, platform words, connector tools/prompts/guides, space
  spending, or building and fixing yaks apps. For changes to a hosted app, start
  its space's Operator. Shapes are vocabulary; migrations are
  data-migration; pricing is yaks-app-business.
---

# The yaks.app platform

Design for partial success. Saving a draft can succeed while publishing
waits. Commit each independent obligation with the work it follows
(`effects-and-rules`) so it can resume after an outage. Keep authorization
and required reads explicit. For independent extras, `part` from
`@yaks/effects/progress` reports a failed read through the callback you
supply and lets the rest of the page load. Show what survived, the dependency
and the next action from the saved records (`ui-building`). Test a dependency
going away, reopening the page and resuming without repeating a delivery.

For work on a hosted app, read [Hosted apps and platform pages](apps-and-pages.md)
and start its space's Operator rather than editing the app from this checkout.

The guide (`plugins/yaks-app/public/docs/`) is the one account of what yaks.app can
do: Operators, a person's own assistant and our reviewers learn the platform
from it and nothing else. So a change that alters what yaks.app or a yaks app
can do (a tool, an ability, a limit, a price, something it stops doing)
changes the guide page that covers it in the same commit, including any line
that says it can't. Grep `public/docs` for the feature's words, its tool names
and "not supported" to find those lines, and cite the code behind each line
you write or check (`writing-documentation`, Cite what you checked). When
`land` answers with documents citing code the landing changed, update
them before you finish.

Every person's apps run here: their recipe boxes and trip plans, their sign-ins,
the message they haven't sent yet. Every commit on main reaches all of them
within minutes, and nothing stands in between. A change that is merely wrong on
yak.sh can lock someone out here, lose what they typed or break their app, and
a careless wake is billed by the row across every store at once.

So work here the way you'd work in a building full of other people's things:
gently with what they hold, quick to put back what you moved, aware that every
room you walk into costs something. What we're proud of is quiet: an app that
costs nothing while nobody is in it, a deploy nobody notices, a rename a client
never feels. What makes us wince is a deploy that signs everyone out, a default
that opens a door, a poll that wakes every store on the platform.

workers/yak/README.md is the reference for bindings, the Worker's own secrets
and setup; this is the map and the feel.

New code goes in a @yaks/* package, never in workers/yak (M-17). workers/yak is
becoming wrangler.toml, `config.ts`, the generated imports and an entry of about
30 lines (D-456). Every other file in it is code on its way out: change one to
fix it or to move it out, never to add to it. The [kernel and serving reference](kernel-and-serving.md) names the
files that still hold code so you can find it, not as the place to extend.

## Read by task

The files below are beside this `SKILL.md`, in `.claude/skills/yaks-app/`.
Read the file that matches the work with your checkout's file reader. Open a
second file if the work crosses into its subject.

| If you are working on… | Read |
| --- | --- |
| A hosted app, draft or preview; yaks.app pages, including the homepage; page graph sockets; what the Operator can see of a page | [Hosted apps and platform pages](apps-and-pages.md) |
| Package ownership, Worker routes, bindings, kernel wiring, front, raster, tunnel or sandbox; Worker test fixtures | [Kernel composition and request serving](kernel-and-serving.md) |
| Production or staging rollout, CI, Workers Builds, rollback or sandbox image | [Workers Builds, deploys and rollback](deploys.md) |
| Directory records, names and handles, serving copies or batched directory requests | [Directory and serving copies](directory.md) |
| App store internals, Durable Object limits, isolates, memory or boot failures | [App stores and Durable Object limits](store-runtime.md) |
| Billed row reads, scans, runaway objects or row profiles | [Billed reads, scans and row profiles](store-reads.md) |
| Store alarms, idle stores, install and discovery, app vocabulary or query compatibility | [Store alarms, deployment and vocabulary](store-lifecycle.md) |
| App and space trash, roles, attribution, sign-in, tokens or saved input | [Access, attribution and retained data](access-and-identity.md) |
| MCP tools, listing compatibility, prompts, app MCP or guide and skill generation | [Connector tools, prompts and guide](connector-and-guide.md) |
| Metering, allowances, spend views or a new source of spending | [Space budgets and metering](spending.md) |
| Platform news, Operator mail and phone calls, or app error updates | [Operator conversations, mail and phone calls](operator-and-mail.md) |
| Live errors, refusals, test accounts, reports or stuck requests | [Production debugging and test accounts](debugging.md) |

When this skill is wrong or missing something, fix it in the same change.
