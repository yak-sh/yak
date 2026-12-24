import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import type { Comp } from '@yaks/graph'
import { instructionsOf } from '@yaks/session/told'
import { assertEquals, assertRejects } from '@std/assert'
import { promptEntry, snapshot } from '@yaks/context'
import {
  instructionFiles,
  instructionsFor,
  openingFor,
} from '@yaks/session/instructions'

import type { Harness } from './store.ts'
import { input } from '../openai/responses.ts'
import { PART, voice, wear } from '@yaks/persona'
import { kindsIndex } from '@yaks/vocab'
import { projection } from '../persona/owed.ts'
import { begin } from '@yaks/session/begin'
import { attachedWorkspace, harness } from './testing.ts'
import { local } from './local.ts'
import { inheritedInstructions } from './legacy_instructions.ts'

test('instruction admission snapshots machine files in stable ancestor order', async () => {
  let h = await harness()
  let dir = await Deno.makeTempDir()
  try {
    await Deno.mkdir(dir + '/home/.agents', { recursive: true })
    await Deno.mkdir(dir + '/repo/sub', { recursive: true })
    await Deno.writeTextFile(dir + '/home/.agents/AGENTS.md', 'global')
    await Deno.writeTextFile(dir + '/repo/AGENTS.md', 'repo')
    await Deno.writeTextFile(dir + '/repo/sub/AGENTS.md', 'nested')
    let attached = await attachedWorkspace(h, dir)
    let machine = await attached.workspaces.connect(attached.workspace)
    let files = await instructionFiles(
      machine,
      dir + '/repo/sub',
      dir + '/home',
    )
    assertEquals(files.map((f) => f.body), ['global', 'repo', 'nested'])
    let snapshot = promptEntry(
      's',
      1,
      files[1].body,
      files[1].source,
      'shared',
      files[1].revision,
    )
    await Deno.writeTextFile(dir + '/repo/AGENTS.md', 'changed')
    assertEquals(snapshot.content, { body: 'repo' })
    assertEquals(files[1].revision.length, 64)
    assertEquals(
      (await instructionFiles(
        machine,
        dir + '/repo/sub',
      )).length,
      2,
    )
    await assertRejects(() => instructionFiles(machine, dir + '/absent'))

    let project = crypto.randomUUID()
    let persona = crypto.randomUUID()
    let task = crypto.randomUUID()
    await Deno.mkdir(dir + '/orphan')
    await Deno.symlink('.tasks/AGENTS.md', dir + '/orphan/AGENTS.md')
    await h.g.apply([
      { entity: { eid: project }, project: {} },
      {
        entity: { eid: persona },
        persona: { home: project },
        doc: { title: 'Common', body: 'Keep the owner’s inputs.' },
      },
      {
        entity: { eid: '$includes' },
        edge: { from: project, to: persona },
        contains: {},
      },
      { entity: { eid: task }, task: {}, filed: { project } },
    ])
    let binding = await attachedWorkspace(h, dir + '/orphan')
    let home = { workspace: binding.workspace, cwd: dir + '/orphan' }
    // A projection gone missing is refused where nothing is worn; the work's
    // persona is worn instead of read, so no file stands in for it.
    await assertRejects(
      () => instructionsFor(h.g, home, binding.workspaces),
      Error,
      'Instruction projection is missing',
    )
    await assertRejects(
      () => openingFor(h.g, home, binding.workspaces),
      Error,
      'Instruction projection is missing',
    )
    let opened = await openingFor(h.g, home, binding.workspaces, {
      work: task,
    })
    assertEquals(opened, { files: [], persona })
    // A file that is the worn persona's projection is left out; another stays.
    await Deno.mkdir(dir + '/kept')
    await Deno.writeTextFile(
      dir + '/kept/AGENTS.md',
      projection(h.g.vocab)((await wear(h.g.storage, h.g.vocab)(persona))!),
    )
    let kept = await attachedWorkspace(h, dir + '/kept')
    let said = { workspace: kept.workspace, cwd: dir + '/kept' }
    assertEquals(
      (await openingFor(h.g, said, kept.workspaces, { work: task })).files,
      [],
    )
    await Deno.writeTextFile(dir + '/kept/AGENTS.md', 'Mind the gap.')
    let admittedFiles =
      (await openingFor(h.g, said, kept.workspaces, { work: task })).files
    assertEquals(admittedFiles.map((f) => f.body), ['Mind the gap.'])
    let session = await begin(h.g, 'Fix this task.', {
      files: admittedFiles,
      home,
      work: task,
      using: {},
    })
    assertEquals((await h.g.get([session]))[0].filed, { project })
    let entries = await h.g.read(line`.entry.session=${session}&.prompt&*`)
    assertEquals(entries.map((e) => (e.content as Comp).body), [
      admittedFiles[0].body,
    ])
  } finally {
    await Deno.remove(dir, { recursive: true })
    await h.close()
  }
})

let attached = async (h: Harness, dir: string) => {
  return await attachedWorkspace(h, dir)
}

test('graph-only instruction admission never acquires a default machine', async () => {
  let h = await harness()
  try {
    assertEquals(await instructionsFor(h.g, {}), [])
  } finally {
    await h.close()
  }
})

test('a session begun for a person holds their words, and none of the instructions', async () => {
  let h = await harness()
  try {
    let [ada] = await h.g.apply([{ entity: { eid: '$ada' }, doc: {} }])
    let session = await begin(h.g, 'work', {
      files: [await snapshot('Repository guidance.', 'AGENTS.md')],
      using: {},
      by: ada.entity.eid,
    })
    let said = (await h.g.read(line`.entry.session=${session}&*`)).map((b) => [
      String((b.content as Comp).body),
      (b.created as Comp).by ?? null,
      (b.created as Comp).via,
    ])
    assertEquals(said.sort(), [
      ['Repository guidance.', null, session],
      ['work', ada.entity.eid, session],
    ])
  } finally {
    await h.close()
  }
})

test('instruction items map to ordered developer messages, never user text', () => {
  assertEquals(
    input([
      { kind: 'user', text: 'before' },
      { kind: 'instruction', text: 'new guidance' },
      { kind: 'user', text: 'after' },
    ]),
    [
      { role: 'user', content: [{ type: 'input_text', text: 'before' }] },
      {
        role: 'developer',
        content: [{ type: 'input_text', text: 'new guidance' }],
      },
      { role: 'user', content: [{ type: 'input_text', text: 'after' }] },
    ],
  )
})

test('root admission is snapshotted and explicit later context is an instruction', async () => {
  let dir = await Deno.makeTempDir()
  let requests: import('@yaks/model').Request[] = []
  await Deno.writeTextFile(dir + '/AGENTS.md', 'shared rule')
  let h = await harness()
  let a = await local({
    h,
    ...await attached(h, dir),
    model: (req) => {
      requests.push(req)
      return Promise.resolve({
        id: 'r',
        model: 'fake',
        items: [{ kind: 'assistant', text: 'ok' }],
      })
    },
    name: 'fake',
    cwd: dir,
  })
  try {
    let id = await a.start('work')
    await a.idle(id)
    assertEquals(
      requests[0].items.filter((i) => i.kind == 'instruction').map((i) =>
        i.text
      ),
      ['From the system:\nshared rule'],
    )
    await Deno.writeTextFile(dir + '/AGENTS.md', 'changed rule')
    await a.instruct(id, 'additional rule', 'test')
    await a.idle(id)
    assertEquals(
      requests.at(-1)!.items.filter((i) => i.kind == 'instruction').map((i) =>
        i.text
      ),
      ['From the system:\nshared rule', 'From the system:\nadditional rule'],
    )
  } finally {
    await a.close()
    await Deno.remove(dir, { recursive: true })
  }
})

test('a native session carries its chosen graph persona into the model request', async () => {
  let dir = await Deno.makeTempDir()
  let h = await harness()
  let requests: import('@yaks/model').Request[] = []
  let persona = crypto.randomUUID()
  await h.g.apply([{
    entity: { eid: persona },
    doc: { title: 'Operator', body: 'Attend to the task graph.' },
    persona: {},
  }])
  await Deno.writeTextFile(dir + '/AGENTS.md', 'Repository guidance.')
  let a = await local({
    h,
    ...await attached(h, dir),
    cwd: dir,
    name: 'fake',
    model: (req) => {
      requests.push(req)
      return Promise.resolve({
        id: 'r',
        model: 'fake',
        items: [{ kind: 'assistant', text: 'ok' }],
      })
    },
  })
  try {
    let id = await a.start('work', { persona })
    await a.idle(id)
    // The machine's file is a snapshot. The persona is no entry: the box
    // wears it, so each ask is told it as it reads then (./wear_test.ts).
    assertEquals(
      requests[0].items.filter((i) => i.kind == 'instruction').map((i) =>
        i.text
      ),
      ['From the system:\nRepository guidance.'],
    )
    // The kinds index opens it, and the persona follows.
    assertEquals(
      requests[0].instructions,
      kindsIndex(h.g.vocab) + PART +
        voice(h.g.vocab)((await wear(h.g.storage, h.g.vocab)(persona))!)
          .trimEnd(),
    )
    let [session] = await h.g.get([id])
    assertEquals((session.session as Comp).persona, persona)
  } finally {
    await a.close()
    await Deno.remove(dir, { recursive: true })
  }
})

test('retired CLI instructions are omitted on future asks without rewriting history', async () => {
  let dir = await Deno.makeTempDir()
  let h = await harness()
  let requests: import('@yaks/model').Request[] = []
  let a = await local({
    h,
    ...await attached(h, dir),
    cwd: dir,
    name: 'fake',
    model: (req) => {
      requests.push(req)
      return Promise.resolve({
        id: 'reply',
        model: 'fake',
        items: [{ kind: 'assistant', text: 'ok' }],
      })
    },
  })
  let retired =
    'You are an agent in a self-contained harness. You have a shell, and the ' +
    'graph you yourself live in: your transcript, the work on your list and ' +
    'the programs you start are all entities you can read and write with the ' +
    'graph_ tools. Be terse; say what you did, not what you are about to do.'
  try {
    await Deno.writeTextFile(dir + '/AGENTS.md', 'Keep repository guidance.')
    let index = kindsIndex(h.g.vocab)
    assertEquals(index.startsWith('# Kinds'), true)
    let id = await a.start('first')
    await a.idle(id)
    assertEquals(requests[0].instructions, index)
    assertEquals(
      requests[0].items.filter((i) => i.kind == 'instruction').map((i) =>
        i.text
      ),
      ['From the system:\nKeep repository guidance.'],
    )
    let history = await a.transcript(id)
    let ask = history.find((b) => b.ask)!
    await h.g.apply([{
      entity: { eid: ask.entity.eid },
      sending: { instructions: retired },
    }])
    await a.send(id, 'continue')
    await a.idle(id)
    assertEquals(requests.at(-1)!.instructions, index)
    // An ask inheriting the index it was sent is sent it once.
    await a.send(id, 'again')
    await a.idle(id)
    assertEquals(requests.at(-1)!.instructions, index)
    assertEquals(
      ((await a.transcript(id)).find((b) => b.entity.eid == ask.entity.eid)!
        .sending as Comp).instructions,
      retired,
    )
    let current = await a.transcript(id)
    let latest = current.filter((b) => b.ask).at(-1)!
    assertEquals(await instructionsOf(h.g, latest.sending as Comp), index)
    // A child of historical context must not reintroduce the old baseline.
    let child = crypto.randomUUID()
    await h.g.apply([
      {
        entity: { eid: child },
        session: { id: child },
        fork: { from: String((ask.ask as Comp).through) },
      },
      {
        entity: { eid: crypto.randomUUID() },
        entry: { session: child },
        content: { body: 'child assignment' },
        using: ask.using,
        sending: { ...(ask.sending as Comp), instructions: retired },
      },
    ])
    await a.idle(child)
    assertEquals(requests.at(-1)!.instructions, index)
    await h.g.apply([{
      entity: { eid: latest.entity.eid },
      sending: { instructions: 'Custom instructions stay.' },
    }])
    await a.send(id, 'custom')
    await a.idle(id)
    assertEquals(requests.at(-1)!.instructions, 'Custom instructions stay.')
  } finally {
    await a.close()
    await Deno.remove(dir, { recursive: true })
  }
})

test('explicit configuration and custom inherited instructions remain supported', () => {
  assertEquals(inheritedInstructions(undefined, 'configured'), 'configured')
  assertEquals(inheritedInstructions('custom', 'configured'), 'custom')
  assertEquals(inheritedInstructions('', 'configured'), '')
})
