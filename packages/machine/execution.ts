// Durable command receipts live on the launch filesystem, not in a connector
// object's memory. Reconnecting observes that receipt and never relaunches it.
import { scope } from '@yaks/process/isolate'
import { CallError } from '@yaks/tools/errors'
import type { Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Proc } from './mod.ts'
import { recordings } from './recording.ts'
import {
  type ComputerTransport,
  decode,
  quote,
  shellStat,
  tooBig,
  unbase64,
  type Workspace,
  type WorkspaceTarget,
} from './workspace.ts'

let absolute = (path: string) => {
  if (
    !path.startsWith('/') || path.includes('\0') ||
    path.split('/').includes('..')
  ) throw new Error('Workspace paths must be absolute and contain no ..')
  return path.replace(/\/+$/, '') || '/'
}
let fileAt = (root: string, path: string) =>
  absolute(path.startsWith('/') ? path : root + '/' + path)
let safeId = (id: string) => {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw new Error('Invalid durable process handle')
  }
  return id
}
let encode = (bytes: Uint8Array) => {
  let out = ''
  for (let byte of bytes) out += String.fromCharCode(byte)
  return btoa(out)
}

// A PID is safe to signal only while its original Linux birth token matches.
// The supervisor creates its own session; no unrelated/adopted process is killed.
// The birth file holds the boot id and the process start time, a line each.
// Only bash builtins run here, so a look costs one shell and no forks.
let identity =
  `token() { local stat; read -r born < /proc/sys/kernel/random/boot_id && read -r stat 2>/dev/null < /proc/"$1"/stat || return 1; set -- \${stat##*) }; born="$born
\${20}"; }
owned() { local boot= start=; pid=; test -f "$d/pid" && test -f "$d/birth" || return 1; read -r pid < "$d/pid" || :; case "$pid" in ''|*[!0-9]*) return 1;; esac; { read -r boot && read -r start; } < "$d/birth" || return 1; test -n "$boot" && token "$pid" && test "$born" = "$boot
$start"; }`

// Old receipts can be much larger than this and a single line can fill one.
let readBytes = 512 * 1024

// Keep a stable prefix for byte-offset readers, then drain the rest for a
// bounded tail. A command never loses its pipe because its receipt is full.
let capture = `capture() {
  head -c ${256 * 1024}
  if IFS= LC_ALL=C read -r -n 1 -d '' overflow; then
    printf '\\n[Workspace output truncated after 256 KiB; up to 64 KiB follows at exit.]\\n'
    tail -c ${64 * 1024}
  fi
}`

/** Bind a concrete workspace to an explicitly connected Linux computer.
 * bash, setsid, flock, base64 and /proc are required at the target. No default
 * computer or caller-relative receipt directory is inferred. */
export let executionWorkspace = (
  g: Graph,
  transport: ComputerTransport,
  target: WorkspaceTarget,
): Workspace & Pick<Required<Workspace>, 'output'> => {
  let root = absolute(target.root), receipts = absolute(target.receipts)
  let location = (id: string) =>
    `${receipts}/${safeId(target.workspace)}/${safeId(id)}`
  let processFor = (call: string) =>
    derivedEid(`workspace process|${target.workspace}|${call}`)
  let { recording, during } = recordings()
  // `asked` is the id a caller knows the work by: the call, until `start` has
  // answered the process.
  let row = async (id: string, asked = id) => {
    let [record] = await during(
      asked,
      'reading its process record',
      () => g.get([id], ['process', 'exit']),
    )
    if (!record?.process) return
    let process = record.process as Comp
    if (process.workspace != target.workspace) {
      throw new Error('Process belongs to another workspace')
    }
    return { process, exit: record.exit }
  }
  let observed = async (id: string, asked = id): Promise<Proc | null> => {
    let record = await row(id, asked)
    if (!record) return null
    let data = await transport.execute(
      `set -eu\nd=${quote(location(id))}\n${identity}
if test -f "$d/exit"; then printf 'exit '; cat "$d/exit"
elif owned; then printf 'running %s' "$pid"
elif test -f "$d/exit"; then printf 'exit '; cat "$d/exit"
elif test -f "$d/launched"; then printf 'lost'
else printf 'pending'; fi`,
    )
    let [state, value] = data.trim().split(/\s+/)
    if (state == 'exit' || state == 'lost') {
      // An empty receipt, which a full disk left, says the run ended and not
      // with what.
      let code = state == 'exit' && value ? Number(value) : null
      if (code != null && !Number.isSafeInteger(code)) {
        throw new Error('Invalid process exit receipt')
      }
      if (!record.exit) {
        await during(
          asked,
          'recording what the machine said of it',
          () =>
            g.apply([{
              entity: { eid: id },
              exit: code == null ? {} : { code },
            }]),
        )
      }
      return {
        ...record.process.pid != null
          ? { pid: Number(record.process.pid) }
          : {},
        exit: { code },
      }
    }
    if (state == 'running') {
      let pid = Number(value)
      if (!Number.isSafeInteger(pid) || pid <= 0) {
        throw new Error('Invalid process pid receipt')
      }
      if (record.process.pid != pid) {
        await during(
          asked,
          'recording what the machine said of it',
          () => g.apply([{ entity: { eid: id }, process: { pid } }]),
        )
      }
      return { pid }
    }
    if (state != 'pending') throw new Error('Invalid process receipt')
    return {}
  }
  let writeBytes: NonNullable<Workspace['writeBytes']> = async (
    path,
    content,
  ) => {
    await target.enter?.()
    let file = fileAt(root, path),
      parent = file.slice(0, file.lastIndexOf('/')) || '/'
    // A path the workspace can't create or write is the caller's, answered
    // as a refusal the way a read's is, not a broken connector (bug
    // 0cdeff4b): the control script succeeds and says which.
    let answer = await transport.execute(
      `if err=$({ mkdir -p -- ${quote(parent)} && printf '%s' ${
        quote(encode(content))
      } | base64 -d > ${
        quote(file)
      }; } 2>&1); then printf 'ok\\n'; else printf 'path\\n%s' "$err"; fi`,
    )
    if (answer.startsWith('path\n')) {
      throw new CallError(
        'path',
        `Cannot write ${path}: ${answer.slice(5).trim()}`,
      )
    }
    if (!answer.startsWith('ok\n')) {
      throw new Error('Invalid workspace file response')
    }
  }
  return {
    poll: transport.poll,
    recording,
    start: async (command, cwd, call, session) => {
      let directory = cwd == null ? root : fileAt(root, cwd)
      let id = call ? processFor(call) : crypto.randomUUID()
      let asked = call ?? id
      let prior = await row(id, asked)
      if (
        prior &&
        (prior.process?.command != command || prior.process?.cwd != directory)
      ) {
        throw new Error(
          'Call receipt already names another command or directory',
        )
      }
      if (!prior) {
        try {
          await during(
            asked,
            'recording it before the machine was asked',
            () =>
              g.apply([{
                entity: { eid: id },
                process: {
                  workspace: target.workspace,
                  command,
                  cwd: directory,
                  ...call ? { request: call } : {},
                },
                $was: { process: { workspace: null } },
                // Whose command it is, so it ends with its session
                // (./targets.ts).
                ...session ? { $actor: { via: session } } : {},
              }]),
          )
        } catch (error) {
          let winner = await row(id, asked)
          if (
            !winner || winner.process?.command != command ||
            winner.process?.cwd != directory
          ) throw error
        }
      }
      // The record is down first: it is what keeps a directory in use.
      await target.enter?.()
      let d = location(id)
      let vars = Object.entries(
        session ? target.env?.(session, call) ?? {} : {},
      )
        .map(([name, value]) =>
          value == null ? `unset ${name}\n` : `export ${name}=${quote(value)}\n`
        ).join('')
      let supervisor = `d=${quote(d)}
${identity}
printf '%s' "$$" > "$d/pid"
token "$$" && printf '%s\n' "$born" > "$d/birth"
touch "$d/launched"
set +e
${capture}
${vars}(cd -- ${quote(directory)} && bash -c ${quote(command)}) 2>&1 | capture
code=\${PIPESTATUS[0]}
printf '%s' "$code" > "$d/exit.tmp" && mv -- "$d/exit.tmp" "$d/exit"`
      // flock serializes competing workers at the original target. A claim is
      // never removed: interruption between claim and launch is ambiguous, not
      // permission to execute a non-idempotent command again.
      await transport.execute(`set -eu
umask 077
d=${quote(d)}
mkdir -p -- "$d"
exec 9>"$d/lock"
flock -x 9
if test ! -f "$d/claimed"; then
  touch "$d/claimed"
  printf '%s' ${quote(supervisor)} > "$d/run"
  if test -d /run/systemd/system; then
    uid=$(id -u)
    export XDG_RUNTIME_DIR="/run/user/$uid"
    export DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus"
    ${
        scope('yak-process-' + id, target.limits).map(quote).join(' ')
      } setsid bash "$d/run" 9>&- </dev/null >"$d/output" 2>&1 &
  else
    setsid bash "$d/run" 9>&- </dev/null >"$d/output" 2>&1 &
  fi
  launcher=$!
  while test ! -f "$d/launched"; do
    if ! kill -0 "$launcher" 2>/dev/null; then wait "$launcher"; exit 1; fi
    sleep 0.01
  done
fi`)
      await observed(id, asked)
      return id
    },
    receipt: async (call) => {
      let id = processFor(call)
      return await row(id) ? id : undefined
    },
    look: (id) => observed(id),
    tail: async (id, n) => {
      if (!Number.isSafeInteger(n) || n < 0) {
        throw new Error('Tail count must be a nonnegative integer')
      }
      if (!await row(id) || n == 0) return []
      let output = await transport.execute(
        `d=${
          quote(location(id))
        }; if test -f "$d/output"; then tail -c ${readBytes} -- "$d/output" | tail -n ${n}; fi`,
      )
      return output ? output.replace(/\n$/, '').split('\n') : []
    },
    output: async (id, from) => {
      if (!Number.isSafeInteger(from) || from < 0) {
        throw new Error('Output offset must be a nonnegative integer')
      }
      if (!await row(id)) return new Uint8Array()
      let text = await transport.execute(
        `d=${quote(location(id))}; if test -f "$d/output"; then tail -c +${
          from + 1
        } -- "$d/output" | head -c ${readBytes} | base64; fi`,
      )
      return unbase64(text)
    },
    kill: async (id, signal) => {
      if (!['SIGTERM', 'SIGKILL'].includes(signal)) {
        throw new Error('Unsupported process signal')
      }
      if (!await row(id)) return
      await transport.execute(
        `set -eu\nd=${
          quote(location(id))
        }\n${identity}\nif test ! -f "$d/exit" && owned; then kill -${
          signal.slice(3)
        } -- -"$pid"; fi`,
      )
    },
    read: async (path) => {
      await target.enter?.()
      // Missing/unreadable user paths are an invocation result, not a broken
      // computer connector. Keep the control script successful in that case.
      let answer = await transport.execute(
        `file=${
          quote(fileAt(root, path))
        }; if test -f "$file" && test -r "$file"; then printf 'ok\n'; base64 < "$file"; else printf 'path\n'; fi`,
      )
      if (answer.startsWith('path\n')) {
        throw new CallError(
          'path',
          'File is not a readable regular file: ' + path,
        )
      }
      if (!answer.startsWith('ok\n')) {
        throw new Error('Invalid workspace file response')
      }
      return decode(answer.slice(3))
    },
    readBytes: async (path, max) => {
      await target.enter?.()
      let answer = await transport.execute(
        `file=${
          quote(fileAt(root, path))
        }; if test -f "$file" && test -r "$file"; then size=$(stat -L -c %s -- "$file"); if test "$size" -gt ${max}; then printf 'size\\n%s' "$size"; else printf 'ok\\n'; base64 < "$file"; fi; else printf 'path\\n'; fi`,
      )
      if (answer.startsWith('size\n')) {
        throw tooBig(path, Number(answer.slice(5)), max)
      }
      if (answer.startsWith('path\n')) {
        throw new CallError(
          'path',
          'File is not a readable regular file: ' + path,
        )
      }
      if (!answer.startsWith('ok\n')) {
        throw new Error('Invalid workspace file response')
      }
      return unbase64(answer.slice(3))
    },
    stat: async (paths) => {
      await target.enter?.()
      return shellStat(transport.execute)(
        paths.map((path) => fileAt(root, path)),
      )
    },
    writeBytes,
    write: (path, content) =>
      writeBytes(path, new TextEncoder().encode(content)),
  }
}
