// The sandbox's detached supervisor. Its socket, receipts and output live on
// the host, outside the bind mount commands see. Every child remains in this
// supervisor's limited scope; it cannot reach the user manager to escape it.

/** The operations that start a guest process to touch a file. They take as long
 * as the box makes them; every other one answers from the supervisor's memory
 * and its own small files. */
export let fileOps = ['read', 'export', 'stat', 'write']

/** How long the supervisor lets one file operation run, in seconds. */
export let FILE_SECONDS = 60

export let sandboxRunner = String.raw`
import base64, errno, json, os, queue, signal, socket, subprocess, sys, tempfile, threading, time

root = sys.argv[1]
with open(root + '/config.json') as f:
    config = json.load(f)
commands = root + '/commands'
os.makedirs(commands, mode=0o700, exist_ok=True)
lock = threading.RLock()
live = {}

def save(path, data):
    temp = path + '.tmp'
    with open(temp, 'w') as f:
        json.dump(data, f)
    os.replace(temp, path)

def path_for(id):
    if not id or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-' for c in id):
        raise ValueError('invalid command id')
    return commands + '/' + id

def state(id):
    try:
        with open(path_for(id) + '.json') as f:
            return json.load(f)
    except FileNotFoundError:
        return None

# A supervisor that died cannot safely signal a recorded PID: it may have
# been reused. A scope is stopped before replacement, and old receipts end
# with unknown status, never a second launch of the same durable call.
for name in os.listdir(commands):
    if name.endswith('.json'):
        path = commands + '/' + name
        with open(path) as f:
            old = json.load(f)
        if 'exit' not in old:
            old['exit'] = {'code': None}
            save(path, old)

with open('/proc/self/cgroup') as f:
    group = next(line.strip()[3:] for line in f if line.startswith('0::'))
cgroup = '/sys/fs/cgroup' + group
with open(cgroup + '/cpu.max') as f:
    quota, period = f.read().split()
with open(cgroup + '/memory.max') as f:
    memory = f.read().strip()
with open(cgroup + '/pids.max') as f:
    tasks = f.read().strip()
limits = config['limits']
if (quota == 'max' or int(quota) / int(period) > limits['cpuQuota'] / 100 + 0.00001
        or memory == 'max' or int(memory) > limits['memoryMax']
        or tasks == 'max' or int(tasks) > limits['tasksMax']):
    raise RuntimeError('sandbox scope did not apply its CPU, memory and task limits')

# Each bwrap mounts the workspace overlay anew, and a mount empties the workdir
# it is given: one shared with a command still running takes that command's
# copy-up away (every first write under an untouched directory fails ENOENT).
# So every mount gets a workdir of its own, inside the sandbox's.
def mounting():
    bwrap = list(config['bwrap'])
    if '--overlay' in bwrap:
        work = bwrap.index('--overlay') + 2
        bwrap[work] = tempfile.mkdtemp(dir=bwrap[work])
    return bwrap

# Every guest process is the kernel's first choice when the scope runs out of
# memory, so an out-of-memory kill takes the command, never this supervisor.
def argv(args, cwd='/workspace', env=None):
    result = ['/usr/bin/choom', '-n', '1000', '--'] + mounting()
    for key, value in (env or {}).items():
        result += ['--setenv', key, value]
    return result + ['--chdir', cwd, '--'] + args

# Fail before lending a machine if namespaces or the read-only system cannot
# actually execute. Never fall back to an unrestricted host command.
subprocess.run(argv(['/bin/bash', '-c', 'true']), check=True)

# One reaper, one sequential control server and a few file threads, all started
# before any guest: look/kill stay available when guest forks fill TasksMax, and
# while file operations are slow.
def reap():
    while True:
        with lock:
            for id, child in list(live.items()):
                code = child.poll()
                if code is not None:
                    value = state(id)
                    value['exit'] = {'code': code if code >= 0 else 128 - code}
                    save(path_for(id) + '.json', value)
                    live.pop(id, None)
        time.sleep(0.025)

threading.Thread(target=reap, daemon=True).start()

# A path that holds no file the guest may read or write: the caller's mistake.
class PathFault(Exception):
    pass

# The sandbox runs as many processes and threads as its limit lets it.
class Full(Exception):
    pass

def pids(name):
    with open(cgroup + '/pids.' + name) as f:
        return f.read().strip()

# How often this scope's own limit refused a fork. An older kernel has no
# .local file, and counts the scope's own refusals in the other.
def refusals():
    try:
        said = pids('events.local')
    except FileNotFoundError:
        said = pids('events')
    return int(dict(line.split() for line in said.splitlines())['max'])

def full():
    return Full('the sandbox is full: its commands hold ' + pids('current') + ' of ' + tasks +
                ' processes and threads, so this was not done. Wait for a running command to'
                ' end or stop one, then try again, with fewer at once.')

# Every guest starts here. A fork the scope's limit refused is the sandbox's own
# commands' doing, and its caller can wait or stop one; any other refused fork is
# the host's, and says what the scope held.
def launch(args, **how):
    before = refusals()
    try:
        return subprocess.Popen(args, **how)
    except BlockingIOError as e:
        if refusals() > before:
            raise full() from None
        raise RuntimeError(str(e) + ', refused outside the sandbox, which holds ' +
                           pids('current') + ' of ' + tasks + ' processes and threads') from None

# A file operation, run in the guest on its path p. Python starts bare
# (-I -S) and a failure says the last line of its traceback alone: printing
# the whole one loads more of Python than the operation does. A path fault
# exits 3, so the host can tell it from a failure of ours.
def run_file(code, path, data=None):
    script = ('import errno, os, sys\np = sys.argv[1]\ntry:\n    ' + code.replace('\n', '\n    ') +
              '\nexcept Exception as e:\n    print(f"{type(e).__name__}: {e}", file=sys.stderr)'
              '\n    sys.exit(3 if getattr(e, "errno", None) in (errno.ENOENT, errno.EACCES,'
              ' errno.ENOTDIR, errno.EISDIR, errno.EROFS) else 1)')
    before = refusals()
    with launch(argv(['/usr/bin/python3', '-I', '-S', '-c', script, path]),
                stdin=subprocess.DEVNULL if data is None else subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
        try:
            out, err = child.communicate(data, timeout=${FILE_SECONDS})
        except subprocess.TimeoutExpired:
            raise RuntimeError('file operation still running after ${FILE_SECONDS} s: ' + path) from None
        finally:
            if child.poll() is None:
                child.kill()
    said = err.decode(errors='replace').strip()
    if child.returncode == 3:
        raise PathFault(said)
    if child.returncode:
        # bwrap started, and the limit refused the fork it makes itself.
        if os.strerror(errno.EAGAIN) in said and refusals() > before:
            raise full()
        raise RuntimeError(said)
    return out

# What each path in the JSON list p names, its links followed: the kind and,
# where it names something, its canonical path. An unreachable path is
# missing, as a shell's test -e says.
STAT = '''import json, stat
said = []
for q in json.loads(p):
    try:
        mode = os.stat(q).st_mode
    except OSError:
        said.append({'kind': 'dangling' if os.path.islink(q) else 'missing'})
        continue
    kind = 'file' if stat.S_ISREG(mode) else 'directory' if stat.S_ISDIR(mode) else 'other'
    said.append({'kind': kind, 'canonical': os.path.realpath(q)})
sys.stdout.write(json.dumps(said))'''

# A file of at most as many bytes as stdin says: ok and its bytes, or its size.
SIZED = '''size = os.path.getsize(p)
if size > int(sys.stdin.read()):
    print(size)
else:
    sys.stdout.buffer.write(b"ok\\\\n" + open(p, "rb").read())'''

def handle(request):
    op = request['op']
    if op == 'hello':
        return {'cgroup': cgroup, 'cpu': [quota, period], 'memory': memory, 'tasks': tasks}
    if op == 'start':
        id = request['id']
        with lock:
            prior = state(id)
            if prior is not None:
                return prior
            # The receipt precedes the external act; an ambiguous receipt is
            # inspectable, but must never cause a durable call to run twice.
            value = {}
            save(path_for(id) + '.json', value)
            try:
                with open(path_for(id) + '.out', 'ab') as output:
                    child = launch(argv(['/bin/bash', '-c', request['command']],
                        request['cwd'], request['env']), stdin=subprocess.DEVNULL,
                        stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
                value['pid'] = child.pid
                save(path_for(id) + '.json', value)
                live[id] = child
            except Exception:
                value['exit'] = {'code': None}
                save(path_for(id) + '.json', value)
                raise
            return value
    if op == 'look':
        with lock:
            return state(request['id'])
    if op == 'tail':
        try:
            with open(path_for(request['id']) + '.out', 'rb') as f:
                # Scan backwards: a long-running agent's whole log is not a
                # request's memory footprint. Keep arbitrarily wide lines.
                blocks = []
                end = f.seek(0, 2)
                lines = 0
                while end and lines <= request['n']:
                    size = min(end, 65536)
                    end -= size
                    f.seek(end)
                    block = f.read(size)
                    blocks.append(block)
                    lines += block.count(b'\n')
                return b''.join(reversed(blocks)).decode(errors='replace').splitlines()[-request['n']:]
        except FileNotFoundError:
            return []
    if op == 'kill':
        with lock:
            child = live.get(request['id'])
            if child is not None and child.poll() is None:
                try:
                    os.killpg(child.pid, getattr(signal, request['signal']))
                except ProcessLookupError:
                    pass
        return None
    if op == 'read' and 'max' in request:
        said = run_file(SIZED, request['path'], str(request['max']).encode())
        head, _, body = said.partition(b'\\n')
        if head != b'ok':
            return {'size': int(head)}
        return base64.b64encode(body).decode()
    if op in ('read', 'export'):
        code = 'sys.stdout.buffer.write(open(p, "rb").read())'
        if op == 'export':
            code = ('p = os.path.realpath(p); '
                    'assert p.startswith("/workspace/"), "export escapes workspace"; ' + code)
        return base64.b64encode(run_file(code, request['path'])).decode()
    if op == 'stat':
        return json.loads(run_file(STAT, json.dumps(request['paths'])))
    if op == 'write':
        run_file('os.makedirs(os.path.dirname(p), exist_ok=True); '
                 'open(p, "wb").write(sys.stdin.buffer.read())',
                 request['path'], base64.b64decode(request['bytes']))
        return None
    raise ValueError('unknown sandbox operation')

def answer(conn, request):
    try:
        response = {'value': handle(request)}
    except PathFault as e:
        response = {'error': str(e), 'refused': 'path'}
    except Full as e:
        response = {'error': str(e), 'refused': 'full'}
    except Exception as e:
        response = {'error': str(e)}
    with conn:
        try:
            conn.sendall((json.dumps(response) + '\n').encode())
        except OSError:
            pass # the caller stopped waiting

# These threads live as long as the supervisor: --die-with-parent kills a guest
# when the thread that started it ends.
files = queue.SimpleQueue()

def work():
    while True:
        answer(*files.get())

for _ in range(4):
    threading.Thread(target=work, daemon=True).start()

sock = root + '/control.sock'
try:
    os.unlink(sock)
except FileNotFoundError:
    pass
with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as server:
    server.bind(sock)
    os.chmod(sock, 0o600)
    server.listen(128)
    while True:
        conn, _ = server.accept()
        # A caller that stalls while sending is dropped, so others get their turn.
        conn.settimeout(10)
        try:
            with conn.makefile('rb') as f:
                request = json.loads(f.readline())
            conn.settimeout(None)
        except (OSError, ValueError):
            conn.close()
            continue
        if request.get('op') in ${JSON.stringify(fileOps)}:
            files.put((conn, request))
        else:
            answer(conn, request)
`
