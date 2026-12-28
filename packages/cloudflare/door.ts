// A Worker's deploy door as data: which Workers go live with it and in what
// order, what its bundle waits for, and the few steps only it knows. ./deploy
// runs a door; the Worker's own script says one.
import type { Ready } from './lanes.ts'

/** Which script owns each class of Durable Object, by class name. */
export type Owners = { [kind: string]: string | undefined }

/** A wrangler.toml as parsed. */
export type Config = Record<string, unknown>

/** A Durable Object binding of a serving Worker, and a namespace on its
 * account, as ./staged-worker reads them. */
export type Bound = { name: string; namespace_id?: string }
export type Namespace = { id: string; class: string; script: string }

/** The Workers that hold the main Worker's Durable Objects apart from it, so
 * that their code goes live on a schedule of its own. */
export type Hosts = {
  /** Who owns each class now, from what the serving `script` binds. */
  owners: (script: string, all: Namespace[], bound: Bound[]) => Owners
  /** Point a config's object bindings at their owners; whether any moved. */
  bind: (config: Config, env: string | undefined, owners: Owners) => boolean
  /** The classes a host of `script`'s own holds, which its deploy deploys. */
  kinds: (script: string, owners: Owners) => string[]
  /** The module a host is bundled from. */
  entry: (kind: string) => string
  /** A host's config, made from the main Worker's. `bound` names the objects
   * the serving main Worker binds. */
  config: (
    config: Config,
    env: string | undefined,
    script: string,
    kind: string,
    owners: Owners,
    bound: string[],
  ) => Config & { name: string; services: unknown[] }
}

/** The files the main Worker serves beside its modules. */
export type Assets = {
  /** The directory uploaded, from the Worker's. */
  dir: string
  /** The folder in it whose files are named by their bytes. */
  under: string
  /** Names in it that a page waits for: they are served without the Worker
   * first, since Wrangler takes only so many such rules. */
  first: RegExp
  /** Paths of the browser modules, which pages of a past release still ask
   * for, so each deploy keeps them in a bucket. */
  modules: RegExp
  /** Where a path is kept in that bucket. */
  key: (path: string) => string
  /** Other files each deploy keeps in that bucket before it goes live, found
   * in the uploaded directory `dir`: the key of each, and its path there. */
  beside?: (dir: string) => Promise<Record<string, string>>
  /** The bucket's binding in wrangler.toml. */
  bucket: string
}

/** An HTTP check whose answer proves the Worker is in its intended state. */
export type Probe = {
  url: string
  method?: string
  expect?: { status: number; body?: string }
}

export type Door = {
  /** The main Worker's directory, which holds its wrangler.toml. */
  root: string
  /** The repository's, which source maps name their sources from. */
  repo: string
  /** The configs of the Workers deployed with it, from `root`. */
  siblings: string[]
  /** Those of them that bind the main Worker, so go live after it, in turn. */
  after: string[]
  /** Those put live again when unchanged, to take the main Worker's new
   * version through their service bindings. */
  refreshed: string[]
  /** Those `bundle` bundles; Wrangler bundles the rest. */
  bundled: string[]
  /** What a local `dev` runs, the one that takes the port first. */
  dev: string[]
  /** What each container image's name starts with. */
  image: string
  assets: Assets
  hosts: Hosts
  /** A Worker with releases of its own, bound to the main one in production
   * once it fully serves. `publish` answers an exit code. */
  executor: { config: string; binding: string; publish: () => Promise<number> }
  /** An address in each environment that answers when the Worker is well. */
  probes: Record<string, string>
  /** The alternate post-deploy checks when a committed var puts the Worker on hold. */
  held?: {
    variable: string
    value: string
    probes: Record<string, Probe>
  }
  /** Start making what the bundles and uploads read. */
  prepare: () => Ready
  /** Bundle `entry` into `output`, writing esbuild's account of it to `meta`.
   * `apart` names the object classes other Workers hold. */
  bundle: (
    name: string,
    output: string,
    meta: string,
    entry: string,
    apart?: string[],
  ) => Promise<void>
  /** Load what a version just put live will be asked for first; whether that
   * version answered. */
  warm: (env: string, version: string) => Promise<boolean>
}
