#!/usr/bin/env node
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import pkg from './package.json' with { type: 'json' }

if (!process.env.DENO_SQLITE_PATH && !process.env.YAK_SQLITE_PATH) {
  let { pathToLibSqlite } = await import('@effect-native/libsqlite')
  process.env.YAK_SQLITE_PATH = pathToLibSqlite
}

// The npm executable and Deno installer run the same release entry point.
process.argv.splice(
  2,
  0,
  'run',
  '-A',
  '--quiet',
  '--no-lock',
  '--unstable-no-legacy-abort',
  '--config',
  fileURLToPath(new URL('./yak.runtime.json', import.meta.url)),
  `jsr:${pkg.name}@${pkg.version}/yak`,
)
await import('deno/bin.cjs')
