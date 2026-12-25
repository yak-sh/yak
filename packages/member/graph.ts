// Composed person-owned policy, independent of the host's app-level guard.
import type { Host, Options } from '@yaks/host'
import type { Plugin } from '@yaks/graph'
import { type Personal, personal } from './personal.ts'

/** Hosts choose protected components; apps can also declare personal aspects. */
export let plugins = (
  host: Pick<Host, 'vocab' | 'me'>,
  options: Options,
): Plugin[] => [
  personal(
    host.vocab,
    options.personal as Personal | undefined,
    options.through as Personal | undefined,
  ),
  // The write check of the app this graph holds, where its host lends one
  // (./app-authority.ts `appGuard`).
  ...options.guard
    ? [(options.guard as (host: Pick<Host, 'vocab' | 'me'>) => Plugin)(host)]
    : [],
]
