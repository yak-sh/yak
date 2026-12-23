// A person's acts with their friends (@yaks/platform/friend-acts), over this
// Worker's directory and its owners' news.
import type { Friendly } from '@yaks/platform/friend-acts'
import { directory, fetch } from './directory.ts'
import { bound, type Env } from './env.ts'
import { hear } from './owner-news.ts'

export let friendHost = (env: Env): Friendly => ({
  directory: directory(bound(env.DIRECTORY, fetch, env)),
  hear: (people, of) => hear(env, people, of),
})
