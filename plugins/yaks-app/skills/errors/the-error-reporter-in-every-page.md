## The error reporter in every page

The platform inserts its **error reporter** into every HTML page it serves,
once, as an inline script: first inside `<head>`, else first inside `<body>`,
else at the end of a document with neither. So the page waits on no request for
it. There is nothing to import and no opt-in. A page whose worker answers with
its own `Content-Security-Policy` has that policy admit the reporter by its
hash. It reports:

- **A script error.** The message, the stack, the file and the line.
- **A resource that never loaded** — a script, stylesheet, image, or a module in
  a graph one of them pulled. It listens in the capture phase, because that
  failure fires on the element and does not bubble. This failure matters most:
  the page shows a heading and empty space, and nothing else reports it. Before
  reporting one, the reporter requests that file from the server again. If the
  file answers, the load was interrupted, not missing (the person left the page
  while it loaded, or their connection dropped), and it is not reported. A
  module script that fails to load is reported without that check, since the
  file that failed may be one it imports.
- **An unhandled rejection.** Reported as `unhandled rejection: <the reason>`.
- **A same-origin `fetch` that was refused or timed out.** It wraps `fetch` and
  passes every answer through untouched. A server error or timeout is not
  reported if the page asks again within moments and succeeds. A fetch that got
  no answer for any other reason is a dropped connection, and is not reported.
- **What the page logs with `console.error`**, and an error its code caught and
  handed to the reporter.

It reports at most 20 things per page, and separately at most 20 loading states
that never finished, so a render loop that throws every frame does not write a
thousand rows.

A file or `fetch` from another origin that fails is not reported: a 404 for a
script from elsewhere, or an analytics beacon an ad blocker blocked, is not a
failure of the app's files. A script from another origin that _throws_ is
reported. Loaded without `crossorigin`, the browser hides its details, so the
report says only `Script error.` and lists the scripts the page held. When the
page loaded no such script, that message came from a browser extension or the
browser itself, and is ignored.

A rejection reading
`Object Not Found Matching Id:1, MethodName:update,
ParamCount:4`, with no
stack, is also ignored. It comes from CefSharp, a browser embedded in another
program such as a mail link scanner, not from the page.

It sends the response's status and body with each refusal, and the platform
applies the rule above: a deliberate refusal is not filed, and a 4xx that says
the page's code asked wrongly is.

When an error leaves the page blank, the page shows a full-page "Something went
wrong. Try reloading the page." message in the platform's own colors. It does so
only when the page is bare (under 80 characters of text and nothing that draws
pixels in it, checked after `load` or two seconds, whichever comes first), and
only once. When an app worker answers a page navigation with a server error, the
browser gets a plain retry page. A fetch by the app still receives its worker's
response.

A signed-in member who hits a problem can follow the repair on the same page.
The reporter sends a unique key with the report. For failures already filed by
the server, it reads the key from the `x-yak-repair` response header. The page
checks `GET ./api/report?repair=<key>` for that member's report in this app. The
response contains only a `fixed` flag and, when available, a plain `message`.
The page shows when the Operator is working on the problem and when the fix is
verified. A page with content keeps it visible during the repair.

The response headers also name the app's report endpoint as a NEL reporting
endpoint, so the browser sends network failures that never reached the page at
all.
