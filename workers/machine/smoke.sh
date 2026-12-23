#!/bin/bash
# Run in a fresh container without networking.
set -euo pipefail

test "$(id -un)" = agent
test "$(id -u)" = 1000
test "$HOME" = /home/agent
test -w "$HOME"
test -w "$BASH_ENV"
test -w /home/agent/workspace/.git
sudo -n true
HTTP_PROXY=http://127.0.0.1:12345 sudo -n env | grep -qx 'HTTP_PROXY=http://127.0.0.1:12345'

deno --version
node --version
pnpm --version
git --version
gh --version
rg --version
curl --version
jq --version
python3 --version
ssh -V
pgrep --version
git -C /home/agent/workspace rev-parse HEAD
test -z "$(git -C /home/agent/workspace status --porcelain)"

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cd /home/agent/workspace
# Keep the test run on this machine even when passed a file name.
YAK_MACHINE= deno task test packages/fp/hedge_test.ts

deno eval 'if (1 + 1 !== 2) throw Error("runtime")'
git init -q "$scratch/repo"
git -C "$scratch/repo" -c user.name=smoke -c user.email=smoke@example.invalid commit --allow-empty -qm smoke
yak --help > "$scratch/help"
grep -Eq '^  help +every command' "$scratch/help"
printf 'PASS: non-root tools, writable checkout, sudo proxy, offline tests, yak\n'
