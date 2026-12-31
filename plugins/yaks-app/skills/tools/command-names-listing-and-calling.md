## Command names, listing and calling

A command's name is exactly the entry's key, `log_run`, not one prefixed with
the app (`runs__log_run`). The account connector does not list app commands as
individual MCP tools. The custom connector at `https://yaks.app/mcp` exposes two
tools for app commands: **`commands`** lists the available commands and
**`command`** runs one, with the app passed as a separate argument rather than
joined into the command's name. Neither directory connector exposes these tools.
An app's own MCP server lists that app's commands individually.

    command { name: 'log_run', args: { who: 'Ada', miles: 5 } }

`args` holds the command's own arguments, named as `commands` lists them. Pass
`app` beside them when two apps you can reach have a command with the same name,
or when the app is one you use as
[its customer](command-names-listing-and-calling.md#a-customers-assistant).

An app page can ask `GET ./api/commands` for its own commands. The response is
an object keyed by command name, with each command's `description`, `input`,
`required` and `model` fields. It includes only commands this visitor may
discover and call, using the same access rule as `POST ./api/command`. A page
can use it to build its own command menu without copying that access rule.

### A customer's assistant

A person with no seat in a space and no grant on its app is its customer once
they use it signed in: they run one of its commands, or its worker takes
something they send from its page (any request but a `GET`). From then on their
own assistant, connected to `https://yaks.app/mcp`, finds the app in `commands`
by its address and command names. `commands {app: '<space>/<app>'}` says what
each takes, and `command {app: '<space>/<app>', name: …}` runs one as them. A
customer who hasn't used the app yet names it the same way. The app's
descriptions are read, and its commands run, only where the call names it.

A customer is offered the `floor: "person"` commands, and on an app whose
`access` lets anyone read, the ones with no floor too: the same as at the app's
page and its
[own MCP server](the-apps-own-mcp-server.md#the-apps-own-mcp-server). The app's
data stays as closed as before, so a command that acts for a customer is a
`worker` command that checks the caller owns what it touches.
