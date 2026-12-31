## Calling commands without MCP

An agent can use the
[guide at the app's URL](../store/using-an-app-from-an-agent.md#using-an-app-from-an-agent)
to find commands and send `{name, args}` as JSON to `./api/command`. Guests can
call commands available to visitors. To act for a person, request a token that
includes changes and commands. A read-only token allows data queries but cannot
run commands, even ones marked `readOnly`.

The token covers only the app's own commands listed in the guide. It excludes
internal commands marked `"discoverable": false`, commands with file arguments,
and commands from other apps and connections.
