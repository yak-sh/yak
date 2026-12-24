# Agent machine image

The session machine's tool image (T-126524). Deployable images live under
`workers/`; this is separate from `workers/yak/sandbox/base`, the much larger
Cloudflare builder with its own control server. `packages/machine` owns the
portable machine contract and `packages/process` owns the host's provider.
Neither changes here. Provisioning, resource limits, grants, `sbx` installation,
KVM and Docker sign-in remain provider/host work (T-66643, C-66636).

## Published image

`docker.io/justyaks/yak-machine:main` is the latest successful build. Use the
full Git commit as the tag to select a specific build. The OCI revision label
and the detached checkout record that commit. The local `main` ref starts at the
same commit so test selection and new branches work without a fetch.

On `sbx`, pass the image as `--template docker.io/justyaks/yak-machine:main`
when creating a `shell` sandbox. On Proxmox, pull the image as OCI input to a
container template; the linked-clone provider uses a Proxmox template ID, not a
registry tag.

## Build and publication

Run Docker only on the Docker VM (VM 101, SSH alias `docker-build`). On the VM,
install the publisher and its systemd units from this directory:

```sh
install -D -m 0755 publish.sh /usr/local/libexec/yak-machine-publish
install -D -m 0755 failed.sh /usr/local/libexec/yak-machine-failed
install -m 0644 yak-machine-image.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now yak-machine-image.timer
```

The publisher uses the Docker VM's registry login. It checks main after boot and
every five minutes after a check finishes. It compares the image inputs
(including the Dockerfile and both lockfiles) with the last successful
publication. When they differ, it builds the selected main commit, runs the
smoke check without networking, pushes the commit tag, and advances `:main`. A
failure leaves the comparison state unchanged so the next check retries. Read
`journalctl -u yak-machine-image.service` for build output.

A failed run also reaches the tracker. The unit's `ExecStopPost` (`failed.sh`)
sends the exit and its last 40 journal lines to the box over SSH, where they
become one bug per cause; a retry that fails the same way adds a hit. The VM's
key is `/etc/yak-machine-image/report`, made there with `ssh-keygen -t ed25519`,
and `known_hosts` beside it pins the box's host key. The box's
`~/.ssh/authorized_keys` lets that key do one thing:

```text
restrict,from="10.10.10.101",command="PATH=$HOME/.deno/bin:$PATH yak unit failure yak-machine-image.service --machine docker --exit - --config $HOME/.yak/yak.json" ssh-ed25519 …
```

Only the Dockerfile, the CLI shim and `dependencies.ts` enter the build context.
The build fetches the public checkout at the full `REPO_COMMIT`; it does not
copy host files, credentials, the Docker socket, or a graph database.

## Runtime and dependency cache

The image uses Debian slim on Linux amd64. Deno runs the CLI and tests, as it
does on main. Node runs the checkout's pinned pnpm. The image contains the
frozen workspace install, the pnpm store, the Deno cache, and the repository's
pinned SQLite library and shell. The compiler that builds SQLite is not in the
final image. Install and runtime settings follow main when the Node migration
changes how the CLI and tests launch.

Third-party packages are fetched before the checkout is copied in, from files
`dependencies.ts` writes out of the two lockfiles. Those files leave out the
workspace's own packages, whose changes rewrite the lockfiles many times a day,
so a build reuses the package layer until a third-party package, a patch or the
pnpm version changes. SQLite's layer is reused until `bin/sqlite.ts` changes.
Each commit then adds only its checkout and the links into it.

The `agent` user owns the checkout and caches. The image includes Git, GitHub
CLI, ripgrep, curl, jq, OpenSSH client, Python and process tools. It does not
include Chrome, Docker Engine, a model-agent CLI or account sign-ins.

The system git config ends a GitHub transfer that carries nothing for 30
seconds. It does not shorten a stall before the TLS handshake is done.

## Docker Sandboxes contract

This is a shell image for `sbx create --template IMAGE ... shell`, not an image
for the built-in Claude/Codex agent. It supplies `agent` UID/GID 1000, its
passwd entry and writable `/home/agent`, `/bin/sh`, `/bin/bash`, curl, Git, CA
trust, passwordless sudo preserving proxy variables, and an existing
agent-writable `BASH_ENV=/etc/sandbox-persistent.sh`. `USER agent`, the absolute
workspace and `CMD ["/bin/bash"]` also work with ordinary Docker. There is no
entrypoint that interferes with a provider's command execution. A v3 workload
descriptor, if used, belongs to its integration, not this image.

Contract sources checked October 16, 2026:

```text
https://docs.docker.com/ai/sandboxes/customize/templates/
https://docs.docker.com/ai/sandboxes/customize/kits-v2/
```
