// yak-esbuild's entry (D-40376): @yaks/platform/compiler-worker, given the
// runtime's classes. wrangler.toml binds each by the name exported here.
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers'
import {
  compilerDoor,
  compilerObject,
  type Env,
  shelfDoor,
  type State,
} from '@yaks/platform/compiler-worker'
import { deferred } from '@yaks/workerd'

export let Compiler = deferred(
  DurableObject,
  () => Promise.resolve((ctx: State) => compilerObject(ctx)),
  ['fetch', 'warm', 'take', 'keep', 'alarm'],
)
export let Shelf = deferred(
  WorkerEntrypoint,
  () => Promise.resolve((_ctx: unknown, env: Env) => shelfDoor(env)),
  ['fetch'],
)
export default deferred(
  WorkerEntrypoint,
  () => Promise.resolve((_ctx: unknown, env: Env) => compilerDoor(env)),
  ['fetch', 'warm', 'strip', 'compiled'],
)
