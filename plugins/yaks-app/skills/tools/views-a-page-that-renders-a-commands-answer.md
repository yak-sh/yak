## Views: a page that renders a command's answer

An entry may name a `view`: a page in the app's own files that the person's
agent renders the answer in, instead of returning it as text. Write it like any
other page, deploy it with the app's other files, and name it beside the action:

    "leaderboard": { "tool": true,
                     "description": "Every run so far",
                     "query": ".jog&.created",
                     "view": "leaderboard.html" }

Through the MCP connector the page is a resource at `ui://<space>/<app>/<file>`,
served as `text/html;profile=mcp-app`, and the `commands` listing gives it as
that command's `view`. The link is in the listing rather than in a tool's
`_meta`, because the app has no MCP tool of its own to attach it to. This is the
one limitation of the fixed tool list: an MCP client that renders a widget from
the tool it called finds no widget link in the answer, so the agent fetches the
page and shows it, instead of the client rendering it automatically. Only a page
that a command names can be read through the connector: the app's other files
are served on the web only, and a request for one returns `no resource`. The
Claude and ChatGPT directory addresses omit `command`, so they list and read no
views; `https://yaks.app/mcp` does.

**Relative URLs work.** The connector prepends a `<base href>` pointing at the
app's own address — the same tag the app's pages are served with on the web —
and names that address in the resource's CSP metadata, so `./style.css` and an
image beside `index.html` load. A page carrying a `<base>` of its own keeps it.

**The frame cannot read `./api/` itself.** It is rendered off-origin with no
session cookie, so a `fetch` to the app's `/api/` endpoints arrives
unauthenticated. The view gets its data from the command's answer instead, and
to redraw it sends a `tools/call` of `command` back through the MCP client,
which does identify the caller.

### The view protocol, step by step

1. The page sends `ui/initialize` as a request — with an `id`, so a reply comes
   back; its `result.hostContext.styles.variables` holds the MCP client's own
   theme, where it provides one.
2. Then `ui/notifications/initialized`.
3. The answer arrives as `ui/notifications/tool-result`, and the params'
   `structuredContent` is what the action returned — `{rows: […]}` for a
   `query`, `{entities, aliases}` for an `apply`. An MCP client that forwards
   only the text sends `content` instead, so fall back to reading that.
4. The page reports its height with `ui/notifications/size-changed`, whenever it
   changes.

Everything is `window.parent.postMessage` with a JSON-RPC envelope, and
`e.data.id` matches a reply to the request that asked for it.

### Complete view example

    <!doctype html>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="./style.css" />
    <ol id="board"></ol>
    <button id="today">today only</button>
    <script>
      let call = (method, params) =>
        parent.postMessage({ jsonrpc: '2.0', method, params }, '*')

      let asked = 1
      let request = (method, params) =>
        new Promise((resolve) => {
          let id = asked++
          addEventListener('message', function heard(e) {
            if (!e.data || e.data.id !== id) return
            removeEventListener('message', heard)
            resolve(e.data)
          })
          parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*')
        })

      let sized = () =>
        call('ui/notifications/size-changed', {
          width: document.body.scrollWidth,
          height: document.body.scrollHeight,
        })

      let draw = (data) => {
        board.replaceChildren(...((data || {}).rows || []).map((r) => {
          let li = document.createElement('li')
          li.textContent = `${r.jog.who} — ${r.jog.miles} miles` +
            (r.created ? ` · logged by ${r.created.by.name}` : '')
          return li
        }))
      }

      addEventListener('message', (e) => {
        let msg = e.data
        if (!msg || msg.method != 'ui/notifications/tool-result') return
        draw((msg.params || {}).structuredContent)
      })

      // The redraw: this app's own command, called back through the client.
      today.addEventListener('click', async () => {
        let { result } = await request('tools/call', {
          name: 'command',
          arguments: {
            name: 'since',
            args: { since: new Date().toISOString().slice(0, 10) },
          },
        })
        if (result && !result.isError) draw(result.structuredContent)
      })

      request('ui/initialize', { protocolVersion: '2026-01-26' }).then(() => {
        call('ui/notifications/initialized', {})
        sized()
      })

      new ResizeObserver(sized).observe(document.body)
    </script>

Design the view for a narrow frame: it is rendered inside a conversation.
