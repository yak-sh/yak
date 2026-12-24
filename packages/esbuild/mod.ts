// @yaks/esbuild: an app's code, and compiling the parts of it a runtime cannot
// load as written. The module graph (./graph.ts) is how a host finds what an
// entry reaches, reading TypeScript through a `Strip` it is handed (sucrase's
// is `./strip`, ./strip.ts); the plan (./plan.ts) is what a deploy must
// compile; the compile itself is `./compile` (./compile.ts), which starts
// native esbuild; and a package's home (./home.ts) is where a host serves an
// npm package's files from, filled out of its registry tarball by `./unpack`
// (./unpack.ts).
export {
  modules,
  packageOf,
  type Reached,
  type Read,
  relative,
  resolved,
  script,
  sources,
  specifiers,
  started,
  startsIn,
  type Strip,
  twins,
  typed,
  type Walk,
} from './graph.ts'
export {
  type Answer,
  type App,
  type Ask,
  COMPILER,
  dependencies,
  loaded,
  mapped,
  type Plan,
  plan,
  toolkitOf,
  type Toolkits,
  toolkits,
  Unplanned,
} from './plan.ts'
export { homeOf, REGISTRY, type Tarball } from './home.ts'
export { lockfile, type Pins, pins, REACT, wanted } from './lock.ts'
export {
  type Catalog,
  packageFor,
  type Seed,
  seed,
  toolkitText,
} from './platform.ts'
