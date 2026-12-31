// Only filesystem effects live here. The image's unchanged bytes are
// regenerable, and so are temporary files and package caches; every other
// changed file and original-file deletion is retained.
export let script = String.raw`
import http.client, io, json, os, stat, subprocess, sys, tarfile, time
import urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

root = sys.argv[2] if len(sys.argv) > 2 else '/'
held = os.path.join(root, '.yak-recovery')
baseline = os.path.join(held, 'baseline.json')
# Where archives were once packed. One left in a running container is removed.
archive = os.path.join(held, 'snapshot.tar.gz')
ready = os.path.join(held, 'ready')
saved = os.path.join(held, 'saved.json')
committed = os.path.join(held, 'committed.json')
pending = os.path.join(held, 'pending.json')
excluded = {'.yak-recovery', 'proc', 'sys', 'dev'}
# Temporary files, caches and the yak CLI's versions: each refills itself
# when needed, and together they were most of a 1.7 GB snapshot whose restore
# held a waking sandbox for two minutes. root/.cache is the XDG cache, which
# holds only what can be fetched or computed again, such as a 730 MB
# Playwright browser download the image's own browser had replaced.
regenerable = ('tmp', 'var/tmp', 'var/cache', 'var/lib/apt/lists',
               'root/.npm/_cacache', 'root/.npm/_logs',
               'root/.npm/_update-notifier-last-checked', 'root/.cache',
               'root/.cargo/registry/cache', 'opt/yaks-cli')
def kept(name):
    return not any(name == r or name.startswith(r + '/') for r in regenerable)
# Kernel views, wherever they are mounted (a runtime may mount procfs under
# /run), hold no workbench bytes and refuse some reads with EINVAL.
virtual = {'proc', 'sysfs', 'devtmpfs', 'devpts', 'cgroup', 'cgroup2',
           'mqueue', 'debugfs', 'tracefs', 'securityfs', 'pstore', 'bpf',
           'configfs', 'fusectl', 'binfmt_misc', 'hugetlbfs', 'autofs',
           'nsfs', 'rpc_pipefs'}

def mounts():
    try:
        with open('/proc/mounts') as source:
            lines = source.read().splitlines()
    except OSError:
        return set()
    found = set()
    for line in lines:
        fields = line.split()
        if len(fields) > 2 and fields[2] in virtual:
            point = fields[1].encode().decode('unicode_escape')
            found.add(os.path.normpath(point))
    return found

def path(name):
    return os.path.join(root, name)

def scan():
    found = {}
    skipped = mounts()
    def walk(name):
        if os.path.normpath(path(name)) in skipped or not kept(name):
            return
        try:
            entry = os.lstat(path(name))
        except OSError:
            return
        if stat.S_ISSOCK(entry.st_mode):
            return
        if stat.S_ISDIR(entry.st_mode):
            try:
                children = os.listdir(path(name))
            except OSError:
                return
        found[name] = [entry.st_mode, entry.st_size, entry.st_mtime_ns,
                       entry.st_ctime_ns, entry.st_uid, entry.st_gid]
        if stat.S_ISDIR(entry.st_mode):
            for child in children:
                walk(os.path.join(name, child))
    for name in os.listdir(root):
        if name not in excluded:
            walk(name)
    return found

# Whether a file is as the baseline saw it. Its ctime is left out: a restore
# rewrites every file it brings back, so with it a restored file that matches
# the image would be kept again by every save after.
def same(before, now):
    return before is not None and before[:3] + before[4:] == now[:3] + now[4:]

def delta_same(before, now):
    if before is None or stat.S_ISDIR(now[0]) != stat.S_ISDIR(before[0]):
        return False
    # Directory timestamps and size move when children change. For files,
    # ctime catches same-size writes whose mtime was restored by the caller.
    return before[0] == now[0] and before[4:] == now[4:] if stat.S_ISDIR(now[0]) else before == now

# What an archive of these files holds, told apart from the next one's. The
# ctime stays in, since both are read in one container and it moves with every
# edit. A directory's times and size are left out: a wake alone moves them.
def held_by(before, current):
    changed = {n: m if not stat.S_ISDIR(m[0]) else [m[0]] + m[4:]
               for n, m in current.items() if not same(before.get(n), m)
               and not (stat.S_ISDIR(m[0]) and n in before
                        and before[n][0] == m[0] and before[n][4:] == m[4:])}
    gone = sorted(n for n in before if n not in current and kept(n))
    return {'changed': changed, 'gone': gone}

def read_json(name):
    try:
        with open(name) as source:
            return json.load(source)
    except (FileNotFoundError, ValueError):
        return None

def drop(name):
    if os.path.exists(name):
        os.unlink(name)

# The record only spares a later save, so a disk too full to hold it fails
# nothing: without it the next save is a whole one.
def write_saved(name, holding):
    try:
        with open(name + '.part', 'w') as out:
            json.dump(holding, out)
        os.replace(name + '.part', name)
        return True
    except OSError:
        drop(name + '.part')
        return False

# An archive sent in parts as it is packed, so a save needs no room on the
# disk it saves. Every part but the last is one size, as R2 asks, and at most
# this many are in memory at once.
PART = 5 * 1024 * 1024
AT_ONCE = 4
class Parts:
    def __init__(self, url):
        self.url, self.held, self.size, self.sent = url, bytearray(), 0, []
        self.pool = ThreadPoolExecutor(AT_ONCE)
        self.direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    def put(self, number, content):
        for left in (2, 1, 0):
            try:
                with self.direct.open(urllib.request.Request(
                        self.url + '&part=' + str(number), data=content,
                        method='PUT'), timeout=60) as reply:
                    return json.load(reply)
            except (OSError, ValueError, http.client.HTTPException) as error:
                if not left:
                    said = error.read().decode(errors='replace') if isinstance(
                        error, urllib.error.HTTPError) else ''
                    raise RuntimeError('workbench snapshot part %d failed: %s %s'
                                       % (number, error, said))
                time.sleep(1)
    def send(self, content):
        if len(self.sent) >= AT_ONCE:
            self.sent[-AT_ONCE].result()
        self.size += len(content)
        self.sent.append(self.pool.submit(self.put, len(self.sent) + 1, content))
    def write(self, data):
        self.held += data
        while len(self.held) >= PART:
            content = bytes(self.held[:PART])
            del self.held[:PART]
            self.send(content)
        return len(data)
    def finish(self):
        if self.held:
            self.send(bytes(self.held))
        return {'size': self.size, 'parts': [part.result() for part in self.sent]}

def write_baseline(before):
    with open(baseline + '.part', 'w') as out:
        json.dump(before, out)
    os.replace(baseline + '.part', baseline)

os.makedirs(held, exist_ok=True)
mode = sys.argv[1]
if mode in ('fresh', 'existing'):
    if os.path.exists(baseline):
        print('existing' if os.path.exists(ready) else 'fresh')
    else:
        # A pre-deploy running container has no pristine-image manifest.
        # Keep all its bytes instead of mistaking its files for the image.
        write_baseline(scan() if mode == 'fresh' else {})
        print('fresh')
elif mode == 'ready':
    open(ready, 'a').close()
elif mode == 'saved':
    # The host kept the last archive: until a file changes, another is a copy.
    if os.path.exists(saved + '.next'):
        os.replace(saved + '.next', saved)
elif mode == 'commit':
    identity = sys.argv[3]
    candidate = read_json(pending)
    if candidate and candidate.get('identity') == identity and isinstance(candidate.get('scan'), dict):
        if write_saved(committed, {'identity': identity, 'scan': candidate['scan']}):
            drop(pending)
elif mode in ('changed', 'save'):
    # A missing or incomplete baseline cannot distinguish edits from image
    # files. Keep all eligible files and replace the baseline conservatively.
    try:
        with open(baseline) as source:
            before = json.load(source)
    except (FileNotFoundError, ValueError):
        before = {}
        write_baseline(before)
    current = scan()
    expected = sys.argv[4] if mode == 'save' and len(sys.argv) > 4 else ''
    candidate_identity = sys.argv[5] if mode == 'save' and len(sys.argv) > 5 else ''
    record = read_json(committed)
    valid = record and expected and record.get('identity') == expected and isinstance(record.get('scan'), dict) and all(isinstance(k, str) and isinstance(v, list) and len(v) == 6 for k, v in record['scan'].items())
    # A mismatched or damaged record is never a delta base. The image scan is
    # the safe fallback, so removed image files remain explicit in the archive.
    delta_base = record['scan'] if valid else before
    compare = delta_same if valid else same
    holding = held_by(delta_base, current)
    if mode == 'changed':
        print('unchanged' if read_json(saved) == holding else 'changed')
        sys.exit()
    # Until the host keeps this archive, no record says what is kept, so a cut
    # anywhere from here makes the next save a whole one.
    for stale in (saved, saved + '.next', archive, pending):
        drop(stale)
    # A baseline written before a path was regenerable still lists it.
    removed = sorted({n for n in delta_base if n not in current and kept(n)},
                     key=len, reverse=True)
    parts = Parts(sys.argv[3])
    try:
        with tarfile.open(fileobj=parts, mode='w:gz', dereference=False,
                          compresslevel=1) as out:
            content = json.dumps(removed).encode()
            entry = tarfile.TarInfo('.yak-recovery/deleted.json')
            entry.size = len(content)
            out.addfile(entry, io.BytesIO(content))
            for name, metadata in current.items():
                if not compare(delta_base.get(name), metadata):
                    out.add(path(name), arcname=name, recursive=False)
        # An unstable file is not a successful checkpoint: leave the box alive.
        if scan() != current:
            raise RuntimeError('workbench files changed during snapshot; retry')
        sent = parts.finish()
        write_saved(saved + '.next', holding)
        if candidate_identity:
            write_saved(pending, {'identity': candidate_identity, 'scan': current})
    except BaseException:
        # A failed save must not leave a record a later save could trust.
        for name in (saved + '.next', saved + '.next.part'):
            drop(name)
        raise
    print(json.dumps(sent))
elif mode == 'restore-finalize':
    identity = sys.argv[3]
    restored_scan = scan()
    if not write_saved(committed, {'identity': identity, 'scan': restored_scan}):
        raise RuntimeError('could not commit restored filesystem scan')
    drop(pending)
    print('{}')
elif mode == 'restore':
    # The download is extracted as it arrives and kept nowhere else. A cut one
    # goes on from its last byte, since an archive never changes; three tries
    # in a row that bring nothing fail it.
    started = time.monotonic()
    phase = 'extract'
    for stale in (saved, archive, archive + '.part'):
        drop(stale)
    class Download:
        def __init__(self, url):
            self.url, self.size, self.cuts, self.idle = url, 0, [], 0
            self.open()
            self.progress()
        def progress(self):
            # An exec timeout can kill Python before it handles an error.
            # Leave the last observed progress in stderr, not in the bug title.
            self.noted = time.monotonic()
            print('workbench restore progress: %s %d %s %d %s'
                  % (phase, self.size, sys.argv[4],
                     round(1000 * (self.noted - started)), self.curl.poll()),
                  file=sys.stderr, flush=True)
        def open(self):
            # Asked to continue, curl fails unless the reply starts there.
            self.curl = subprocess.Popen(
                ['curl', '--fail', '--silent', '--show-error', '--noproxy', '*',
                 *(['--continue-at', str(self.size)] if self.size else []),
                 self.url], stdout=subprocess.PIPE)
        def read(self, n=-1):
            while True:
                chunk = self.curl.stdout.read(n)
                if chunk:
                    self.size += len(chunk)
                    self.idle = 0
                    if time.monotonic() - self.noted >= 30:
                        self.progress()
                    return chunk
                code = self.curl.wait()
                if not code or self.idle == 3:
                    return chunk
                self.idle += 1
                self.cuts.append([self.size, code])
                self.progress()
                time.sleep(self.idle)
                self.curl.stdout.close()
                self.open()
        def close(self):
            if self.curl.poll() is None:
                self.curl.kill()
    deleted = '.yak-recovery/deleted.json'
    def remove(source, entry):
        removed = json.load(source.extractfile(entry))
        # The archive lists deleted image entries children first.
        for name in removed:
            target = path(name)
            if os.path.islink(target) or os.path.isfile(target):
                os.unlink(target)
            elif os.path.isdir(target):
                os.rmdir(target)
    directories = []
    def extract(source, entry):
        target = path(entry.name)
        if os.path.islink(target):
            os.unlink(target)
        elif os.path.lexists(target) and not entry.isdir():
            if os.path.isdir(target):
                os.rmdir(target)
            else:
                os.unlink(target)
        elif entry.isdir() and os.path.lexists(target) and not os.path.isdir(target):
            os.unlink(target)
        source.extract(entry, root, filter='fully_trusted')
        if entry.isdir():
            directories.append(entry)
    arriving = Download(sys.argv[3])
    try:
        # Removed names and archived ones never overlap (save), so the
        # deletion list applies wherever it comes, first or, in older
        # archives, last.
        with tarfile.open(fileobj=arriving, mode='r|gz') as source:
            for entry in source:
                if entry.name == deleted:
                    remove(source, entry)
                else:
                    extract(source, entry)
        # Child extraction changes directory timestamps; apply saved directory
        # attributes after all members, deepest first, as tarfile.extractall does.
        for entry in reversed(directories):
            target = path(entry.name)
            source.chown(entry, target, numeric_owner=True)
            source.chmod(entry, target)
            source.utime(entry, target)
        phase = 'drain'
        arriving.progress()
        while arriving.read(1 << 20):
            pass
        if arriving.curl.wait():
            raise RuntimeError('workbench snapshot download failed')
        if arriving.size != int(sys.argv[4]):
            raise RuntimeError('workbench snapshot is incomplete')
    except Exception:
        arriving.progress()
        raise
    finally:
        arriving.close()
    phase = 'scan'
    arriving.progress()
    before = read_json(baseline)
    if before is not None:
        # Refresh the no-op signature after restore, even for legacy full saves.
        write_saved(saved, held_by(before, scan()))
    print(json.dumps({'restoreMs': round(1000 * (time.monotonic() - started)),
                      'cuts': arriving.cuts}))
`
