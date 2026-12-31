## Other env bindings and wrangler.jsonc

Every connection the app uses is on `env` under its binding name: `env.WEATHER`,
`env.OPENAI` (below). Use `STORE`, `APP` and `FILES` to reach this app's data
and files. Calls to the platform from an app worker count toward that app's
request limits.

An app may carry `wrangler.jsonc` or `wrangler.json` beside `worker.js`. The
supported keys are `main` (the app-relative server source path, `worker.js` by
default; directories such as `dist/server.js` are allowed, and the upload
wrapper is internal), `compatibility_date`, `compatibility_flags`, `vars`,
`d1_databases`, `r2_buckets`, `durable_objects.bindings` with local
`class_name`, `migrations`, `vectorize`, `assets`, `vpc_services` and `ai` (both
below). D1 databases, R2 buckets and Vectorize indexes belong to that app;
yaks.app creates them at deploy and reuses them. Files people add need no R2
bucket: `./api/blob` keeps them, read under the app's access and roles
([Files and Uploads](../files/upload-and-read-permissions.md#upload-and-read-permissions)),
and a draft that binds a bucket cannot be previewed. A new Vectorize index also
names its `dimensions` and `metric`, or a `preset`. `app_deploy` reports
unsupported settings and names the bindings, and so does `app_list(app)`.
`assets` takes `directory`, `not_found_handling`, `run_worker_first`, `public`
and `html_redirect_exclude` (above, and [Files and Uploads](../files/SKILL.md)),
and `cache_worker`: on a public app, what the worker answers a signed-out
visitor may be served from the edge cache, and `"cache_worker": false` turns
that off, or a list of paths such as `["/p/*"]` keeps it to those.
`kv_namespaces`, `queues` and `triggers.crons` are refused, each with what to
use instead: Durable Object storage or the app's store, and a `wake` for a
schedule ([Scheduling](../wakes/SKILL.md)). A release that no longer declares a
binding deletes nothing: the bucket, database or index keeps its data,
`app_rollback` to a release that bound it uses the same one, and so does a later
release that declares it again. `app_list(app)` lists each one, bound or not,
and counts what it holds: objects, tables or vectors, and bytes. The photos and
files figure leaves these out. They are removed when the app is erased, 30 days
after it was deleted or sooner if an owner confirms it. A declared binding keeps
its name, including `STORE`, `FILES` or `APP`; otherwise those names are the
bindings described above.

`vpc_services` connects the worker to a machine an owner of the space runs, such
as a server on their computer, without opening a port on it. An owner first
gives the space a tunnel to the machine and opens the paths apps may reach; then
`"vpc_services": [{ "binding": "BOX" }]` gives the worker `env.BOX`, and
`env.BOX.fetch('http://localhost/mail/inbound', init)` is a request to that path
on the machine, made as the app. Only the path and query are forwarded, and a
path an owner has not opened is answered 403. Any `service_id` in the config is
ignored: the machine is always the space's. A space with no tunnel, and an app
installed from another space, are refused it.

That machine can also call outside services through the space's connections
without holding a key. On the machine, an owner of the space runs
`yak machine link <space>`, which keeps the link's token in that machine's vault
as `YAK_LINK` without showing it. The owner then lets the machine use a
connection with `yak machine give <connection>`, and withdraws it with
`yak machine take <connection>`. `yak machine show` lists what the machine may
use. These commands come with the `@yaks/tunnel` plugin in the machine's
`yak.json`. The machine sends the token as `x-yak-link`: `GET /api/machine`
answers a sentinel for each connection by name, and a request to
`/api/machine/fetch?url=<address>` goes on to that address with the key in the
sentinel's place, under the same rules as `./api/fetch`. A redirect's address
comes back as `x-yak-location`. `GET /api/machine/export` answers the space's
export, a copy of its keys that only the owners' recovery keys open; the plugin
fetches it once a day and keeps it as `vault.age` beside the machine's database.
`yak machine unlink`, or disconnecting the tunnel, stops the machine at its next
request. On a paid plan the same token lets the machine's `yak` run its agents
in the space's sandboxes ([Sandbox](https://yaks.app/docs/sandbox.md)).

`ai` gives the worker the AI models the space may spend on:
`"ai": { "binding": "AI" }` gives the worker `env.AI`, and
`await env.AI.run(model, input)` calls a model and returns its output, as
Workers AI's own binding does. It is the app calling `./api/ai/run` as itself,
so every call is charged at the model's price to the space's monthly budget;
once the budget is spent, `run` throws an error saying so. Only the models in
the catalogue are available (see [AI Models](/docs/models)), and it never needs
a Workers AI account of your own.

### Payments without a Stripe key

A worker that charges someone does **not** hold a Stripe key. Payments are a
platform endpoint, `POST ./api/pay/checkout`, which your worker calls through
`env.STORE` exactly as a page calls it, and the charge goes to the seller's own
connected account. You post a cart of product eids and quantities; the price is
read from each `product` row in the app's own store, so the request never
contains an amount of money and there is no key for your worker to leak. Use the
returned URL for Stripe's checkout page, or send `embedded: true` and mount the
returned checkout in your app with `mountPayment`. Payments,
<https://yaks.app/docs/selling.md>, covers the rest.
