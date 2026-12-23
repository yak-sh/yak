/// <reference lib="deno.ns" />
// What every platform tool says about itself: its title and the four MCP
// behavior hints (T-34345, T-34346, T-34347, T-34356). A host reads the hints
// to decide what it may call without stopping to ask, and both connector
// directories review them mechanically — a read-only tool advertised
// destructive is a person asked to approve a list of their own apps.
//
// Writers declare their behavior rather than inheriting a destructive
// transport default; read-only tools never tell a host they can destroy.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { annotated, core } from '@yaks/mcp'
import { stepOf } from '@yaks/tools/title'
import { read } from '@yaks/yaml'
import { connectorTools } from './connector-tools.ts'
import { WORDS } from './content.ts'
import { UNDO } from './guide.ts'
import { PUBLISHED } from './published.ts'
import { packageTools } from './package-tools.ts'
import type { Ctx } from './tool.ts'
import { TOOLS } from './tools.ts'
import { platformVocab } from './vocab.ts'

let sorted = (names: string[]) => [...names].sort()

// The connector's roster: the platform's tools, and the names a directory
// listed that they answer under still (published.ts).
let ROSTER = [...TOOLS, ...PUBLISHED]
// A declared tool's words are its package's vocabulary's (connector-tools.ts).
let DECLARED = new Set(connectorTools.map((t) => t.name))
let WORDED = ROSTER.filter((t) => !DECLARED.has(t.name))

// The words are the file's (tools.yml, M-34605), and this is the pair of
// checks that keeps the file and the roster one list: a row whose name the
// file does not know throws at load (tool-words.ts `worded`), and an entry no row
// claims is a description nobody will ever read.
test('the tool words are the file, and the file is the roster', () => {
  let yml = read(
    Deno.readTextFileSync(new URL('./tools.yml', import.meta.url)),
    'tools.yml',
  ) as Record<string, { title: string; description: string }>
  assertEquals(sorted(Object.keys(yml)), sorted(Object.keys(WORDS)))
  assertEquals(
    sorted(Object.keys(yml)),
    sorted(WORDED.map((t) => t.name)),
    'tools.yml and the roster name different tools',
  )
  // And what a row wears is what its entry says — the one row with a slot
  // (`guide`) says the pages there are, so its description grows from the
  // file rather than matching it.
  for (let t of WORDED) {
    assertEquals(t.title, yml[t.name].title, t.name)
    let said = yml[t.name].description
    let hole = said.indexOf('{{')
    assert(
      hole == -1
        ? t.description == said
        : t.description.startsWith(said.slice(0, hole)),
      `${t.name} does not say what tools.yml says`,
    )
  }
})

test('every platform tool has a title', () => {
  for (let t of ROSTER) {
    assert(t.title, `${t.name} has no title`)
    assert(t.title.length <= 40, `${t.name}'s title is a sentence: ${t.title}`)
    assert(!t.title.endsWith('.'), `${t.name}'s title ends in a period`)
  }
  assertEquals(
    new Set(ROSTER.map((t) => t.title)).size,
    ROSTER.length,
    'two tools share a title',
  )
})

test('a read tool is never destructive, and every write says which', () => {
  for (let t of ROSTER) {
    let a = annotated(t)
    assert(
      !(a.readOnlyHint && a.destructiveHint),
      `${t.name} both reads and destroys`,
    )
    // The declaration is the point: a writer that says nothing gets the safe
    // default, which is a permission prompt nobody chose.
    assert(
      t.readOnly || t.destructive != null,
      `${t.name} writes and never says whether it destroys`,
    )
  }
})

// OpenAI's guidelines 6.3, which Claude's directory reads the same way: a
// write that deletes, overwrites, cancels or revokes access is destructive,
// and a way to undo it does not make it otherwise (T-6165).
test('what deletes, overwrites, cancels or revokes says it destroys', () => {
  let hinted = new Map(
    [...ROSTER, ...packageTools({} as Ctx)].map((t) => [t.name, annotated(t)]),
  )
  for (
    let name of [
      'space_delete',
      'space_set',
      'app_delete',
      'app_set',
      'app_files',
      'app_deploy',
      'app_rollback',
      'app_update',
      'app_unpublish',
      'app_transfer',
      'app_secret_set',
      'app_secret_remove',
      'secret_set',
      'secret_remove',
      'store_load',
      'store_restore',
      'sandbox_ship',
      'sandbox_write',
      'sandbox_stop',
      'member_remove',
      'member_roles',
      'role_set',
      'domain_detach',
      'friend_remove',
      'friend_message',
      'number_assign',
      'number_release',
      'operator_stop',
      'mcp_remove',
      'integration_set',
      'integration_publish',
      'task_update',
      'goal_update',
      'face_merge_group',
      'session_stop',
    ]
  ) assertEquals(hinted.get(name)?.destructiveHint, true, name)
  for (
    let name of ['app_new', 'app_restore', 'space_restore', 'session_spawn']
  ) {
    assertEquals(hinted.get(name)?.destructiveHint, false, name)
  }
})

// And the generic tier, whose own package cannot know it (@yaks/mcp
// `CoreOpts.undo`): a store's way back is store_restore, and graph_apply is
// where an agent about to delete a row is reading.
test('graph_apply is told this store has a way back', () => {
  assert(
    core({ vocab: platformVocab(), undo: UNDO })
      .find((t) => t.name == 'graph_apply')!.description.endsWith(UNDO),
    'graph_apply does not end with this store’s way back',
  )
})

test('annotated derives the four hints from the tool', () => {
  assertEquals(annotated({ readOnly: true }), {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  })
  // Silence on a writer is destructive, never the other way.
  assertEquals(annotated({}), {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  })
  assertEquals(
    annotated({ destructive: false, idempotent: true, openWorld: true }),
    {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  )
})

// A check run reads as what it did: a dry run says it checked, and only the
// real merge says it merged. tools.yml keeps the check run's words under `by`
// for `check`, and stepOf picks them by the argument's value (T-8792).
test('a store_merge check run reads as checked, never as merged', () => {
  let merge = TOOLS.find((t) => t.name == 'store_merge')!
  let args = { from: 'give', into: 'website' }
  let dry = stepOf(merge, { ...args, check: true }).done
  let real = stepOf(merge, args).done
  let unchecked = stepOf(merge, { ...args, check: false }).done
  assert(dry.startsWith('Checked') && dry.includes('give'), dry)
  assert(real.startsWith('Merged') && real.includes('give'), real)
  assert(
    unchecked.startsWith('Merged') && unchecked.includes('give'),
    unchecked,
  )
})
