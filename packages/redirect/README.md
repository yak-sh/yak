# @yaks/redirect

A small host that sends bare domains on to another name, `example.com` to
`www.example.com`, with the path and query kept. A bare domain's DNS then needs
only an A record (and an AAAA) at this host's address, which any DNS provider
takes.

- `held(ports)`: the names sent on. `load()` takes the kept copy and `refresh()`
  fetches the list, `{ "example.com": "www.example.com" }`, from the host the
  names belong to. A list that cannot be had, is malformed, goes round or is
  suddenly empty changes nothing, so visitors are still sent on while that host
  is down.
- `sent(req, to)`: what a visitor is answered, a temporary redirect browsers
  don't keep, or a 404 for a name not on the list. A visitor back within ten
  seconds is sent on with a `yak-again` mark in the query: their browser
  remembers an older site sending `www` to the bare name, and only a URL it
  hasn't asked for gets past that.
- `allowed(req, to)`: whether a certificate may be asked for, as Caddy's `ask`
  puts it.

```ts
import { equal } from '@yaks/testing'
import { sent } from '@yaks/redirect'

let to = (name: string) => name == 'ada.com' ? 'www.ada.com' : undefined
let went = sent(new Request('https://ada.com/menu?day=2'), to)
equal(went.headers.get('location'), 'https://www.ada.com/menu?day=2')
```

- `./certificates`: `certificates(ports)` keeps a certificate at Google
  Certificate Manager for each name, for a host behind Google's load balancer.
  It is authorized by a DNS record, so it is issued while the name still points
  at its old site. The list's host is told each name's record and when the load
  balancer first serves it over HTTPS, and points the name here only then. A
  name off the list for a day loses its certificate.

## Running it

`./serve` is the process, and `Caddyfile` the [Caddy](https://caddyserver.com)
in front of it. Caddy answers ports 80 and 443 and gets each name's certificate
at its first visit, once `./serve` says the name is on the list
([on-demand TLS](https://caddyserver.com/docs/automatic-https#on-demand-tls)).
Nothing here depends on whose machine it is.

| Setting         | What it is                                                   |
| --------------- | ------------------------------------------------------------ |
| `REDIRECT_LIST` | the URL the list is fetched from                             |
| `REDIRECT_KEY`  | the bearer it is fetched with                                |
| `REDIRECT_COPY` | the file the copy is kept in                                 |
| `HOST`          | the address it listens at, 127.0.0.1; `0.0.0.0` in the image |
| `PORT`          | the port visitors come in on, 8080                           |
| `ASK_PORT`      | the port Caddy asks at, 9123                                 |

Several machines behind one address must share Caddy's certificate storage,
since the check for a certificate can reach any of them.

`Dockerfile` is the same process as an image, for a host that answers HTTPS
itself. It is built from `packages/`:

```sh
docker build -f packages/redirect/Dockerfile -t redirect packages
```

Keep `REDIRECT_COPY` on storage that outlives the container, or one started
while the list cannot be had sends nobody on.

On Cloud Run, set `REDIRECT_BUCKET` to a private Cloud Storage bucket and
`REDIRECT_COPY` to the object name. Each region reads that object at startup and
replaces it after fetching a changed, nonempty list. Give the runtime service
account object read and write access to that bucket only. Inject `REDIRECT_KEY`
from Secret Manager, and use instance-based billing so the list refresh can run
between requests.

Google's load balancer needs forwarding rules for port 80 as well as 443, on its
IPv4 and IPv6 addresses. Without the port 80 ones, `http://` visits to a bare
name fail. Both ports use the same URL map.

Behind Google's load balancer, set `REDIRECT_CERTIFICATES` to its certificate
map (`projects/<project>/locations/global/certificateMaps/<map>`) and
`REDIRECT_FRONT` to its IPv4 address. The runtime service account then needs
`roles/certificatemanager.editor` on the project. Without them, each name is
reported ready as it is listed, since Caddy gets its certificate at the first
visit. Reports are posted to `REDIRECT_LIST` with the same key.

With them, a name is reported ready after ten trusted handshakes in a row, three
seconds apart, since a new certificate reaches Google's servers one by one.

Set the Cloud Run HTTP readiness probe to `/.well-known/yak-redirect-ready` and
keep at least one instance per region. Setting `REDIRECT_DRAIN=1` in one region
makes that region reject readiness probes and redirect requests. This lets you
test regional failover without deleting the Cloud Run service.
