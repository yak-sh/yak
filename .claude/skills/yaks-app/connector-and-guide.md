# Connector tools, prompts and guide

- **The connector**: the tools Claude and ChatGPT call. A new tool is declared
  in the owning package's vocab and run by its `./tools` facet, listed in a
  store's config, or, where it works across a person's spaces, declared as
  `named` in that vocab and named in `config.ts` `connector`; the older tools are in `tools.ts` and the door is `@yaks/connector/connector-door`,
  both moving to each owner's `./tools` and @yaks/mcp (T-163667);
  `plugins/yaks-app/` owns the connector prompts and guide.
- **An app's own MCP server**: `app-mcp.ts` answers `<app>/mcp` for every app,
  the address a business hands its customers' assistants (printbound.net/mcp).
  Its tools are the app's commands the caller may run
  (@yaks/connector/app-command `admits`: a `floor: "person"` command is open to
  anyone signed in, even on a private app), and its OAuth token is granted for
  that one door (oauth-provider.ts `unwrapped`), never the person's account.

## The connector

Once a listing is published, clients build on it. A tool's name, arguments,
answer and `outputSchema` keep answering until the next listing (M-37853); a
rename serves the old name as a declaration in the owning package's `listed.vocab.json`, run by its `listed-tools.ts`, listed in
`tools/list` like any tool: a client installed from a directory's snapshot
checks the live list before it calls, and a name missing there fails in the
client ("was not returned by tools/list") without reaching us. A client also
holds every answer to the `outputSchema` its tool is listed with and refuses one
that doesn't fit, after we answered 200. Every tool whose answer is entities is
listed with agent.ts `ROWS`, the generic bundle plus the row words a store and
the composing read put beside components (`kind`, `space`): a new row word is
declared there, or every read answering it fails in the client. @yaks/mcp checks
each answer against its listing as it leaves and reports one that doesn't fit.

Prompts and examples start from the person's own situation, never a scenario
invented for them (M-37856; the owner on one such example, verbatim: "these are
still made-up scenarios"). The guide's list of taken words lives in
`plugins/yaks-app/public/docs/components.md`, and `guide_test.ts` keeps it true.

Guide pages live in `plugins/yaks-app/public/docs/<slug>.md`; their frontmatter
supplies the connector's title, brief and description. The title and
description together become the page's skill description in the plugin, which
the Agent Skills format caps at 1024 characters. A title is the subject's
standard technical name (Frontend Data, Backend Code, Performance), and the page
is explicit, technical reference (`writing-documentation`). Link each offered
page from `plugins/yaks-app/public/docs.md` and add its slug to `PAGES` in
`plugins/yaks-app/guide.ts`. The pre-commit hook redraws the connector skills under
`plugins/yaks-app/` from the page and stages them (a page too long for one read
becomes a SKILL.md that lists a file for each `##` section,
`plugins/yaks-app/skill-files.ts`, so a section's heading should say what it
covers), and `plugins/yaks-app/content.ts`
is written wherever the Worker is built or tested (`gen.ts`); don't edit those
projections by hand. Examples and claims must be checked against the
implementing packages and working apps, not just against other prose.
