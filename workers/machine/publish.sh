#!/bin/bash
# Run on the Docker VM. Publish the last successful image until inputs change.
set -euo pipefail

state=${1:?Usage: publish.sh STATE_DIRECTORY}
mkdir -p "$state"
cd "$state"
exec 9>publish.lock
flock 9

image=docker.io/justyaks/yak-machine
if [[ ! -d main.git ]]; then
  git init --bare main.git
  git --git-dir=main.git remote add origin https://github.com/yak-sh/yak.git
fi
git --git-dir=main.git fetch --depth=1 --filter=blob:none \
  origin refs/heads/main
revision=$(git --git-dir=main.git rev-parse FETCH_HEAD)
inputs=$(git --git-dir=main.git ls-tree "$revision" -- workers/machine deno.json deno.lock \
  .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml patches bin/sqlite.ts \
  bin/workspace-dependencies bin/workspace-dependencies.ts)
if [[ -f published && $(<published) == "$inputs" ]]; then
  exit 0
fi

tag="$image:$revision"
context=$(mktemp -d)
# The registry retains revision tags; the builder only needs the current image.
# Every run drops its own tag, then the untagged images of this repository: moving
# `main` leaves the image it named before, about 4 GB, on the disk.
cleanup() {
  rm -rf "$context"
  docker image rm "$tag" >/dev/null 2>&1 || true
  docker image prune --force \
    --filter label=org.opencontainers.image.source=https://github.com/yak-sh/yak || true
}
trap cleanup EXIT
git --git-dir=main.git archive "$revision" workers/machine | tar -xf - -C "$context"
build="$context/workers/machine"
docker build --platform linux/amd64 --build-arg "REPO_COMMIT=$revision" -t "$tag" "$build"
docker run --rm -i --network none --hostname localhost --cpus=1 --memory=2g "$tag" bash -s < "$build/smoke.sh"
docker push "$tag"
docker tag "$tag" "$image:main"
docker push "$image:main"
printf '%s\n' "$inputs" > published.new
mv published.new published
