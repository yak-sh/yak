# @yaks/browser

`@yaks/browser` controls an isolated browser through a narrow action interface.
The host supplies a browser driver, a credential resolver and a clock. Each site
declares its login form, permitted destinations, sign-in challenge and safe
page. The controller serializes browser work and pauses agent input and
observations while signing in or when a person has control.

A site is data (`Site` in `@yaks/browser/site`), and `siteOf` reads one given as
JSON, so a person enrolls a website without code: its pages (`*` stands for one
path segment), its login form's selectors, a challenge step where an emailed or
texted code is typed (`Run.verify`), and the page and session cookies that show
it is signed in (`*` keeps every secure cookie of its host or a parent domain).
The action `download` hands back the file a link on a page targets, fetched by
the page as the signed-in site, or with no link the page itself printed as a
PDF.

`@yaks/browser/cloudflare` implements the driver with Browser Run and uses
Puppeteer privately. `@yaks/browser/session` handles the lifetime of one-off
browser visits.

## Attach a browser machine

The space owner registers the machine with `machine_register`. Generate a
machine-only credential with `openssl rand -hex 32` and keep it in a private
file on the machine. Pass the SHA-256 of the credential text, without the
trailing newline, as `browser_key_hash`. Pass `clis=[]` for a browser-only
machine. Use the full `machine` ID from the tool's structured result. An empty
`browser_key_hash` detaches the browser. Register a fresh hash to rotate the
credential.

The connector needs Deno and a sandboxed Chromium executable. Copy
`machine-connector.ts`, `machine-extension.ts`, `machine-pool.ts` and
`machine-wire.ts` into `/opt/yak-browser` and
`machine-service/yak-browser@.service` into `/etc/systemd/system`.

Register each space separately with a fresh credential. Pick a short instance
name for each registration and create its unprivileged system user and group
(`yak-browser-<instance>`). Keep its credential at
`/etc/yak-browser/<instance>/key` with root-only access. Set
`YAK_BROWSER_ADDRESS` in `/etc/yak-browser/<instance>/machine` to
`wss://yaks.app/api/managed-browser/machine?space=<slug>&machine=<id>`.
Optionally set `YAK_BROWSER_WARM_HOSTS` to the comma-separated hostnames of the
first site's allowlist in that same file. The connector warms the most recently
requested allowlist as capacity permits.

Use a dedicated guest with bounded CPU and memory. The sample nftables
configuration is for a Proxmox guest with IPv4 internet access and a resolver at
`10.10.1.1`. It blocks inbound connections and restricts outbound traffic to
public web addresses and that resolver. Enable nftables, then enable and start
`yak-browser@<instance>.service` for each registration. Each connector dials out
to its space over a separate connection. An idle Chromium starts with a blank
profile in that instance's private runtime directory. Each process and profile
is used for one run and discarded when it closes. Chromium's DevTools protocol
travels over a pipe inside the guest.

A machine run can load an extension. `browser_start` takes `extension`, an https
address of a ZIP of the unpacked build, with `manifest.json` at its root or in
one folder. The address must be reachable from the browser machine, not just
from the caller. The supplied firewall blocks private networks, so a private
file-share URL (such as `shared.yak.sh` on the box's setup) won't work there.
The connector fetches it, unpacks it into the run's profile and starts Chromium
with `--load-extension`. The run's tabs share the extension's context, and
`browser_act` `{kind: 'extension'}` opens its side panel page in a tab (`path`
names another of its pages). Without `connection`, the run signs in to no site:
its web pages are yaks.app's own, the only host it reaches, and `browser_act`
takes the `connection` reference `browser_start` returned. A site with no
`login` opens on its first page. Cloudflare's browser loads no extensions.

Space Settings lists registered machines and their browser capability. The same
`browser_start` and `browser_act` tools use the registered backend and the same
vault sign-in, site policy and private takeover. Machine runs use the guest's
resources without drawing on the space's browser budget.
