# Agent machine, not the Cloudflare builder in workers/yak/sandbox/base.
# Build context: workers/machine. Linux amd64 deliberately: the Deno download
# and Debian manifest below are architecture-specific. No host checkout/secrets.
FROM debian:trixie-slim@sha256:918311b7b6c4c6f68b232ba516584925f6c78ad82b6fd534b98979df6438e483 AS runtime

# The snapshot pins transitive dependencies too. Refresh it with the explicit
# package versions; never trade reproducibility for a floating apt upgrade.
RUN printf 'deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/20261015T000000Z trixie main\ndeb [check-valid-until=no] http://snapshot.debian.org/archive/debian-security/20261015T000000Z trixie-security main\n' > /etc/apt/sources.list \
 && rm /etc/apt/sources.list.d/* \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
    bash=5.2.37-2+b10 ca-certificates=20250419 \
    curl=8.14.1-2+deb13u7 \
    git=1:2.47.3-0+deb13u1 gh=2.46.0-3 jq=1.7.1-6+deb13u4 \
    openssh-client=1:10.0p1-7+deb13u4 procps=2:4.0.4-9 \
    python3=3.13.5-1 ripgrep=14.1.1-1+b4 \
    sudo=1.9.16p2-3+deb13u2 unzip=6.0-29+deb13u1 xz-utils \
 && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*

ARG DENO_VERSION=2.9.8
ARG DENO_SHA256=e890975bc2549807bbcc0b584ffafda72cc7c93349dd99c80483dd784f6c4609
RUN curl -fsSL -o /tmp/deno.zip "https://github.com/denoland/deno/releases/download/v${DENO_VERSION}/deno-x86_64-unknown-linux-gnu.zip" \
 && echo "${DENO_SHA256}  /tmp/deno.zip" | sha256sum -c - \
 && unzip -q /tmp/deno.zip -d /usr/local/bin \
 && rm /tmp/deno.zip \
 && deno --version

# Docker Sandboxes' shell template contract. sudo is confined to the guest;
# no Docker daemon/socket, host state, sign-ins or provider code belongs here.
RUN groupadd --gid 1000 agent \
 && useradd --uid 1000 --gid 1000 --create-home --shell /bin/bash agent \
 && printf 'agent ALL=(ALL) NOPASSWD: ALL\nDefaults:agent env_keep += "HTTP_PROXY HTTPS_PROXY NO_PROXY http_proxy https_proxy no_proxy"\n' > /etc/sudoers.d/agent \
 && chmod 0440 /etc/sudoers.d/agent \
 && visudo -cf /etc/sudoers.d/agent \
 && touch /etc/sandbox-persistent.sh \
 && chown agent:agent /etc/sandbox-persistent.sh

# Main runs the CLI and tests on Deno; its workspace installer runs pnpm on Node.
ARG NODE_VERSION=22.24.0
ARG NODE_SHA256=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2
RUN curl -fsSL -o /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" \
 && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
 && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 \
 && rm /tmp/node.tar.xz \
 && node --version

# A GitHub transfer that carries nothing for 30 seconds fails: git by itself
# waits for as long as the connection stays open. System config, so it holds for
# every user and beside any ~/.gitconfig a provider writes.
RUN git config --system http.https://github.com/.lowSpeedLimit 1 \
 && git config --system http.https://github.com/.lowSpeedTime 30

ENV HOME=/home/agent \
    BASH_ENV=/etc/sandbox-persistent.sh \
    DENO_DIR=/home/agent/.cache/deno

# A public, shallow checkout at an immutable commit, not COPY of a developer's
# .git (which could contain credentials, other worktrees and uncommitted work).
# Every commit runs this stage again. The stages below copy files out of it, and
# Docker reuses their layers while those files' contents stay the same.
FROM runtime AS checkout
ARG REPO_COMMIT
USER agent
WORKDIR /home/agent/workspace
RUN test "${#REPO_COMMIT}" = 40 \
 && git init . \
 && git remote add origin https://github.com/yak-sh/yak.git \
 && git -c protocol.version=2 fetch --filter=blob:none --depth=1 origin "${REPO_COMMIT}" \
 && git checkout --detach FETCH_HEAD \
 && test "$(git rev-parse HEAD)" = "${REPO_COMMIT}" \
 && git branch main HEAD
COPY dependencies.ts /tmp/dependencies.ts
# Without the lock: given it, Deno downloads every package it lists.
RUN deno run -A --no-config --no-lock --node-modules-dir=none \
    /tmp/dependencies.ts . /tmp/dependencies \
 && cp -r .npmrc pnpm-workspace.yaml patches /tmp/dependencies/

# The test runner needs the pinned SQLite library and shell even for one test.
# Keep the compiler in this stage, not in the shell template.
FROM runtime AS sqlite
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev
USER agent
COPY --from=checkout /home/agent/workspace/bin/sqlite.ts /tmp/sqlite.ts
RUN deno run -A --no-config /tmp/sqlite.ts && deno run -A --no-config /tmp/sqlite.ts shell

# Every third-party package, before the commit that uses them.
FROM runtime AS dependencies
USER agent
WORKDIR /tmp/dependencies
COPY --from=checkout --chown=agent:agent /tmp/dependencies/ ./
# Use the package manager version and locks of the checkout, not the host's.
USER root
RUN version=$(jq -er '.packageManager | capture("^pnpm@(?<version>[0-9]+\\.[0-9]+\\.[0-9]+)$").version' package.json) \
 && npm install --global --no-audit --no-fund "pnpm@${version}" \
 && npm cache clean --force
USER agent
RUN pnpm fetch \
 && deno install --node-modules-dir=none \
 && rm -rf /tmp/dependencies

FROM dependencies
COPY --from=sqlite --chown=agent:agent /home/agent/.cache/yak/sqlite/ /home/agent/.cache/yak/sqlite/
COPY --chmod=0755 yak /usr/local/bin/yak
WORKDIR /home/agent/workspace
COPY --from=checkout --chown=agent:agent /home/agent/workspace/ ./
# The packages are already here: this links them into the checkout.
RUN pnpm install --frozen-lockfile --prefer-offline \
 && deno install --node-modules-dir=none --frozen \
 && bin/workspace-dependencies \
 && test -z "$(git status --porcelain)" \
 && yak --help >/dev/null
ARG REPO_COMMIT
LABEL org.opencontainers.image.source="https://github.com/yak-sh/yak" \
      org.opencontainers.image.revision="${REPO_COMMIT}"
CMD ["/bin/bash"]
