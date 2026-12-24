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

Only the Dockerfile and CLI shim enter the build context. The build fetches the
public checkout at the full `REPO_COMMIT`; it does not copy host files,
credentials, the Docker socket, or a graph database.

## Runtime and dependency cache

The image uses Debian slim on Linux amd64. Deno runs the CLI and tests, as it
does on main. Node runs the checkout's pinned pnpm. The image contains the
frozen workspace install, the pnpm store, the Deno cache, and the repository's
pinned SQLite library and shell. The compiler that builds SQLite is not in the
final image. Install and runtime settings follow main when the Node migration
changes how the CLI and tests launch.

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
