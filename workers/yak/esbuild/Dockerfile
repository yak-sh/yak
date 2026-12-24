# The compiler's container (wrangler.toml beside this file, D-40376): Deno
# serving @yaks/esbuild's compile on port 8080, with native esbuild beside it.
# The Worker in front posts each app's ask here with the toolkit catalog.
#
# The build context is packages/esbuild itself (wrangler.toml
# `image_build_context`), so this image changes only when the compiler does:
# the toolkit catalog, which changes with every package, rides each request
# instead. Its host/ directory is what a host runs, never the container
# (Dockerfile.dockerignore), and only that imports other @yaks packages, so
# their dependencies are dropped before the install: the workspace's versions
# are not on npm. The package pins every npm import exactly (package.json), and
# `deno cache` fetches them here, native esbuild for linux/amd64 included, so
# a container that starts downloads nothing before its first compile.
FROM denoland/deno:debian-2.9.1

WORKDIR /compiler
COPY . .
RUN deno eval "let p = JSON.parse(Deno.readTextFileSync('package.json')); for (let n in p.dependencies) if (n.startsWith('@yaks/')) delete p.dependencies[n]; Deno.writeTextFileSync('package.json', JSON.stringify(p))"
RUN deno install --prod --node-modules-dir=auto && deno cache --config deno.json serve.ts

EXPOSE 8080
CMD ["deno", "run", "--cached-only", "--allow-net", "--allow-read", "--allow-env", "--allow-run", "--allow-sys", "--config", "deno.json", "serve.ts"]
