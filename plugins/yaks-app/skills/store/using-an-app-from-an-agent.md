## Using an app from an agent

Paste the page URL into an agent with web access. Each app links to a Markdown
guide at `./llms.txt?guide=1` and a JSON guide at `./llms.json?guide=1`,
relative to the app root. The guides describe the current release, its
components and the commands available to the caller. To request a guide at a
page or deep link, set the `Accept` header.

    curl -fsS -H 'Accept: text/markdown' "$PAGE"
    curl -fsS -H 'Accept: application/json' "$PAGE"

An agent with only GET can follow the guide's sample queries or give
`./llms.json` a URL-encoded `q` just as it would with `./api/query`. Keep any
fragment from the pasted URL. Only the client sees the part after `#`. The guide
links to the app's scripts for details of its share links.

An agent with POST can use the guide's curl examples to save rows with
`./api/apply` or run a command with `./api/command`. Guests use the app's normal
visitor permissions. A signed-out agent that drops cookies between requests may
lose ownership of the rows it creates.

To act for a person without cookies or MCP, send them the guide's approval link.
They sign in, choose read access or access including changes and commands, and
copy the token to the agent. Send it only to that app.

    curl -fsS -H "Authorization: Bearer $TOKEN" "$APP/llms.json?guide=1"

The token lasts up to one hour and depends on the approving browser session. The
platform checks the person's current access on each request. The token doesn't
grant access to other apps' endpoints, Operator attachments or the app's
deployment files.
