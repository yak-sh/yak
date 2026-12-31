## The `yak` CLI and `$YAKS_TOKEN`

The sandbox is signed in as you. Two variables are set in every command's
environment, and the `yak` CLI is installed:

    YAKS_TOKEN   a placeholder for a grant — you, narrowed to this space
    YAKS_HOST    https://yaks.app

So a script in the sandbox can call the same tools your agent has, as you:

    yak app_list
    yak graph query '.recipe'
    yak apply @rows.ndjson

`yak <tool>` runs any tool this connector lists (it reads the list at run time,
so it always matches the connector), and `yak apply` streams a file of NDJSON
bundles into the graph 50 at a time. `curl` reaches the same MCP endpoint if you
prefer to write the JSON-RPC yourself:

    curl -sS "$YAKS_HOST/mcp" \
      -H "authorization: Bearer $YAKS_TOKEN" \
      -H 'content-type: application/json' \
      -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":
           {"name":"app_list","arguments":{}}}'

The container never holds the grant itself. `$YAKS_TOKEN` is a placeholder, and
yaks.app replaces it with the grant in an outgoing request's `Authorization`
header, only on the connector (`https://yaks.app/mcp`) and on a git clone, fetch
or push at your space's own address (`<space>.yaks.app`). Sent anywhere else,
including an app's pages, its `./api/` routes and its uploads, it stays a
placeholder, so a private upload's `url` answers 401. To check one, compare the
`sha256` the upload answered with your file's, and open the `url` in the
`app_preview` browser, which is signed in.

The grant is minted when the container wakes and **expires with the container**:
it is revoked as soon as the sandbox is destroyed, and it expires on its own
soon after the sandbox would have gone to sleep. It never has more permission
than you: it carries no permission of its own, only your membership, and only in
this space.

Deploying a site built in the sandbox, with Vite, Astro, Eleventy or SvelteKit,
is in Backend Code: <https://yaks.app/docs/code.md>.

---

The full guide: <https://yaks.app/docs.md>
