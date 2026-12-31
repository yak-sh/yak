## Fail-open routing and visitor permissions

**Routing through `first` fails open.** The platform remains the outer router.
On a path named in `first`, the front page's worker is middleware the platform
calls before the app that owns the path. A worker there that throws, returns
404, or takes longer than one second is skipped, and the platform routes the
request as if the worker were not there: the request goes to the app that owns
it, exactly as it would with no `first`. A 5xx answer is not skipped: the
visitor receives it. A failure is recorded as an `exception` on the front page,
so `app_errors` lists it and the person's agent is notified
(<https://yaks.app/docs/errors.md>).

When the front page's worker breaks, its `first` routing stops applying, and the
apps that own those paths serve them as usual.

**The front page's own paths do not fail open.** On a path no app claims (step 3
of the routing order), the front page's worker runs the way any app's worker
runs on that app's own paths. A worker that throws there ends the request with a
500 error page, and the throw is recorded the same way. A 404 from the worker
still passes the request on to the front page's files. The one-second limit
applies only on paths named in `first`.

**The worker acts as the visitor.** A request the front page's worker forwards
carries the visitor's identity, never the identity of the app it routes to.
`env.STORE` there reads and writes as the visitor, as it does in any app's
worker, so a route may redirect, decorate or short-circuit a request, and cannot
read a store the visitor could not read themselves. Routing does not bypass
another app's `access`.
