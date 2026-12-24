# The coder image: workers/machine's published image, which holds the yak
# repo's checkout, git objects, packages and caches, with Cloudflare's sandbox
# control server in it. The Coder class (../index.ts) runs it.
#
# Provision with ../base.ts after changing this file, then pin its base-<hash>
# registry reference in both of ../wrangler.toml's Coder containers before
# landing. An older checkout still works: a request's commit is fetched onto it
# (@yaks/git/prepare). A newer digest only leaves less to fetch.
#
# The control server's tag must match @cloudflare/sandbox in ../../package.json.
FROM docker.io/cloudflare/sandbox:0.12.9 AS server

FROM docker.io/justyaks/yak-machine@sha256:86a1fef8d3ab9a08bbaedfdceda348e73fb129021d6e358dfe48b4d6ef7a74a7
# The control server runs commands as root, over files `agent` owns.
USER root
COPY --from=server /container-server/sandbox /container-server/sandbox

# A snapshot keeps only the files that differ from the image's, so a checkout
# changed in place would come back on a later image as a mix of two commits.
# The work is done in a copy, which the image lacks and a snapshot keeps whole.
# The copy stands beside the original, so its relative package links hold.
RUN <<'SETUP'
set -eu
install -m 755 /dev/stdin /usr/local/bin/yak-coder-start <<'START'
#!/bin/sh
# Run at each container start, once its kept files are back.
set -eu
work=/home/agent/work
mark=/home/agent/.yak-coder-image
image=$(cat /etc/yak-coder-image)
if ! test -e "$mark"; then
    rm -rf "$work.part"
    cp -a /home/agent/workspace "$work.part"
    rm -rf "$work"
    mv "$work.part" "$work"
elif test "$(cat "$mark")" != "$image"; then
    # Its packages link into another image's store. Without these records the
    # next bin/workspace-dependencies installs them again.
    rm -f "$work/node_modules/.pnpm/lock.yaml" \
        "$work/node_modules/.pnpm/.yak-lock.yaml" \
        "$work/node_modules/.modules.yaml"
fi
echo "$image" > "$mark"
START
git config --system --add safe.directory '*'
git -C /home/agent/workspace rev-parse HEAD > /etc/yak-coder-image
mkdir /home/agent/work
ln -s /home/agent/work /workspace
SETUP
WORKDIR /workspace
ENTRYPOINT ["/container-server/sandbox"]
