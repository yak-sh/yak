---
name: tools
description: "App Commands (yaks.app). Tool entries in vocab.json that let the person's agent act on an app with no page open: the generated add_ and find_ commands, an entry's description, its argument schemas and $var bindings, the apply and query actions, what a deploy refuses, commands a model may call, the view page an answer is rendered in, and how the commands and command MCP tools list and run them."
---

# App Commands

An app's pages work only while someone has them open. A command works with no
page open: an entry in `vocab.json` marked `"tool": true` declares a command the
person's agent can call, such as log a run, read the leaderboard or close a
shift. This page covers that entry: what it declares, how `$var` variables are
bound and typed, the two actions, what a deploy refuses, the page a command's
answer is rendered in, and how the `commands` and `command` MCP tools list and
run commands.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [When to declare a command](when-to-declare-a-command.md)
- [Generated add_ and find_ commands](generated-add-and-find-commands.md)
- [Declaring a command in vocab.json](declaring-a-command-in-vocabjson.md)
- [Command names, listing and calling](command-names-listing-and-calling.md): A
  customer's assistant
- [Tools of what a person or a space connected](tools-of-what-a-person-or-a-space-connected.md)
- [Tools of what a person or a space connected (part 2)](tools-of-what-a-person-or-a-space-connected-part-2.md):
  Google Calendar and Gmail in the Operator
- [Entry keys](entry-keys.md): description; input and required; Managed browser
  arguments; File arguments; The action: apply, query or worker; floor,
  discoverable and readOnly
- [Calling commands without MCP](calling-commands-without-mcp.md)
- [The app's own MCP server](the-apps-own-mcp-server.md)
- [Template variables](template-variables.md)
- [The apply action](the-apply-action.md)
- [The query action](the-query-action.md)
- [Templates and the security model](templates-and-the-security-model.md)
- [What a deploy refuses](what-a-deploy-refuses.md)
- [Commands the app's models may call ("model": true)](commands-the-apps-models-may-call-model-true.md)
- [Views: a page that renders a command's answer](views-a-page-that-renders-a-commands-answer.md):
  The view protocol, step by step; Complete view example
- [Complete vocab.json example](complete-vocabjson-example.md)
- [Restoring credentials](restoring-credentials.md)
