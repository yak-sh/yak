## Why the app fetches the page: no cross-origin writes

The obvious design, a button on the other site that posts into the app, cannot
be built on yaks.app yet. This is why.

An app's endpoints under `./api/` accept **same-origin requests carrying the
person's cookie**. The person's sign-in cookie is `SameSite=Lax` and the
platform checks the browser's own `Origin` header against the address the
request arrived at, so a script running on `some-recipe-site.example` cannot
`apply` into their app — with or without their cookie, the write is refused. The
one endpoint open to a page on another site is `./api/query`, answered as a
signed-out stranger with the credentials stripped: a read, never a write.

So the bookmarklet **opens the app** rather than posting into it. It passes the
app the address of the page they are on, and the app, which is signed in because
it runs in their own tab on its own origin, does the reading and the writing. So
the flow is: press the bookmarklet, the app opens, and it shows what was saved.

Do not build around an API key or a browser extension of the app's own. An app
has neither: its MCP door (`<space>.yaks.app/<app>/mcp`) takes a token from
yaks.app's sign-in, for an assistant such as ChatGPT or Claude, not for a script
on another site, and nothing packages an app as an extension. A page that tells
the person to paste an API key somewhere teaches them a bad habit, for an
endpoint that refuses cross-origin writes anyway.
