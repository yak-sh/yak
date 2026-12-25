import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import {
  connect,
  connection,
  type Files,
  install,
  lifecycle,
  merged,
  PLUGIN,
  pluginHooks,
  statusLine,
} from './hooks.ts'

let at = 'http://127.0.0.1:8787'
let ours = lifecycle(at)
let theirs = { hooks: [{ type: 'command', command: 'say-hello' }] }

test('an install leads each event and keeps everything else', () => {
  let out = merged({ SessionStart: [theirs] }, ours)
  assertEquals(out.SessionStart.length, 2)
  assertEquals(out.SessionStart[1], theirs)
  assert(
    String(JSON.stringify(out.SessionStart[0])).includes('session context'),
  )
})

test('a second install replaces the first, never doubles it', () => {
  let once = merged(
    { SessionStart: [theirs], UserPromptSubmit: [theirs] },
    ours,
  )
  let twice = merged(once, lifecycle('http://box:9', '/usr/local/bin/yak'))
  assertEquals(twice.SessionStart.length, 2)
  let door = { type: 'http', url: 'http://box:9/session/hook', timeout: 2 }
  assertEquals(twice.PostToolUse, [{ hooks: [door] }])
  assertEquals(twice.PreToolUse, [{ matcher: 'mcp__.*', hooks: [door] }])
  assertEquals(twice.SessionStart[1], theirs)
  assertEquals(twice.UserPromptSubmit.length, 2)
  assertEquals(twice.UserPromptSubmit[1], theirs)
  assert(
    JSON.stringify(twice.UserPromptSubmit[0]).includes('box:9/session/hook'),
    JSON.stringify(twice.UserPromptSubmit[0]),
  )
  assert(
    JSON.stringify(twice.SessionStart[0]).includes('/usr/local/bin/yak'),
    JSON.stringify(twice.SessionStart[0]),
  )
})

test('removing takes ours out and leaves theirs', () => {
  let once = merged({ SessionStart: [theirs], Stop: [theirs] }, ours)
  let gone = merged(once, ours, true)
  assertEquals(gone, { SessionStart: [theirs], Stop: [theirs] })
})

let held = new Map<string, string>()
let files: Files = {
  readTextFileSync: (path) => held.get(String(path))!,
  writeTextFileSync: (path, text) => void held.set(String(path), String(text)),
  mkdirSync: () => {},
}
let config = (had: Record<string, unknown>) => {
  let path = `/${held.size}.json`
  held.set(path, JSON.stringify(had))
  return path
}
let read = (path: string) => JSON.parse(held.get(path)!)

let settings = config({ model: 'opus', hooks: {} })
let removable = config({ model: 'opus', hooks: {} })
install(removable, { server: at }, files)

test('a settings file keeps the keys nobody asked about', () => {
  install(settings, { server: at }, files)
  let said = read(settings)
  assertEquals(said.model, 'opus')
  assertEquals(Object.keys(said.hooks).sort(), [
    'PostToolUse',
    'PreToolUse',
    'SessionEnd',
    'SessionStart',
    'Stop',
    'SubagentStart',
    'UserPromptSubmit',
  ])
})

test('uninstall leaves the settings outside hooks untouched', () => {
  install(removable, { server: at, remove: true }, files)
  assertEquals(read(removable), { model: 'opus' })
})

test('an install takes out the turn hooks an older one wrote', () => {
  let spooled = {
    hooks: [{
      type: 'command',
      command:
        "'deno' run --no-config 'file:///p/packages/session/turn.ts' 'turns.jsonl' || true",
    }],
  }
  let out = merged(
    { Stop: [spooled, theirs], UserPromptSubmit: [spooled] },
    ours,
  )
  assertEquals(out.Stop, [...ours.Stop, theirs])
  assertEquals(out.UserPromptSubmit, ours.UserPromptSubmit)
})

test("the connection goes into Claude Code's config beside everything else", () => {
  let path = config({ numStartups: 3, mcpServers: { docs: { url: 'x' } } })
  assertEquals(connect(path, { server: at }, files), 'yak')
  assertEquals(read(path), {
    numStartups: 3,
    mcpServers: { docs: { url: 'x' }, yak: connection(at) },
  })
  connect(path, { server: at, remove: true }, files)
  assertEquals(read(path).mcpServers, { docs: { url: 'x' } })
})

test('an entry already on this door keeps its name, however its host is spelled', () => {
  let path = config({
    mcpServers: {
      tasks: { type: 'http', url: 'http://localhost:8787/mcp' },
      again: { type: 'http', url: `${at}/mcp/` },
      elsewhere: { type: 'http', url: 'http://localhost:9999/mcp' },
    },
  })
  assertEquals(connect(path, { server: at, name: 'other' }, files), 'tasks')
  assertEquals(read(path).mcpServers, {
    tasks: connection(at),
    elsewhere: { type: 'http', url: 'http://localhost:9999/mcp' },
  })
})

test('an existing local MCP client is replaced and removed on the same door', () => {
  let path = config({
    mcpServers: {
      tasks: connection('http://localhost:8787', '/old/yak'),
      docs: { command: 'docs', args: [] },
    },
  })
  assertEquals(connect(path, { server: at, yak: '/new/yak' }, files), 'tasks')
  assertEquals(read(path).mcpServers, {
    tasks: { type: 'stdio', command: '/new/yak', args: ['mcp', '--host', at] },
    docs: { command: 'docs', args: [] },
  })
  connect(path, { server: at, remove: true }, files)
  assertEquals(read(path).mcpServers, { docs: { command: 'docs', args: [] } })
})

test("the status line is written where the account has none, and a person's own stays", () => {
  let none = config({})
  assertEquals(install(none, { server: at }, files).line, true)
  install(none, { server: 'http://box:9' }, files)
  assertEquals(read(none).statusLine, statusLine('http://box:9'))
  let own = { type: 'command', command: '~/bin/my-line' }
  let mine = config({ statusLine: own })
  assertEquals(install(mine, { server: at }, files).line, false)
  install(mine, { server: at, remove: true }, files)
  assertEquals(read(mine).statusLine, own)
})

test('an account running the plugin is pointed at the server, and the hooks written by hand come out', () => {
  let path = config({ enabledPlugins: { [PLUGIN]: true } })
  install(path, { server: at }, files)
  assertEquals(install(path, { server: 'http://box:9/' }, files).plugin, true)
  let said = read(path)
  assertEquals(said.hooks, undefined)
  assertEquals(said.pluginConfigs, {
    [PLUGIN]: { options: { server: 'http://box:9' } },
  })
  assertEquals(said.enabledPlugins, { [PLUGIN]: true })
})

let root = new URL('../../plugins/yak/', import.meta.url)
let shipped = JSON.parse(
  Deno.readTextFileSync(new URL('hooks/hooks.json', root)),
)

test('the plugin carries the hooks an install writes, posting to its server option', () => {
  assertEquals(shipped.hooks, pluginHooks())
  assertEquals(Object.keys(shipped.hooks), Object.keys(lifecycle(at)))
})

// The server is the plugin's option, a server that is down costs the timeout,
// and only an answer it gave is printed (`--fail`). An event whose payload is
// kept when the post fails hands it to the command line, which may fail too.
test('each plugin hook posts to its server, and says nothing of its own when the server is down', () => {
  let door =
    '"${CLAUDE_PLUGIN_OPTION_SERVER:-http://127.0.0.1:8787}"/session/hook'
  let kept = Object.entries(pluginHooks()).map(
    ([event, [{ hooks: [hook] }]]) => {
      let [, sent, failed] = (hook as { command: string }).command.match(
        /; if answer=\$\((.*?)\); then printf '%s\\n' "\$answer"; (?:else (.*?); )?fi$/,
      )!
      assert(sent.includes('curl --fail --silent --connect-timeout 0.1'), event)
      assert(sent.endsWith(`--data-binary @- ${door}`), event)
      assert(!failed || failed.endsWith('|| true'), event)
      return failed ? event : null
    },
  )
  assertEquals(kept.filter(Boolean), [
    'SessionStart',
    'SubagentStart',
    'UserPromptSubmit',
    'SessionEnd',
  ])
})
