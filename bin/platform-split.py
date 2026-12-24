#!/usr/bin/env python3
"""Where each file of packages/platform goes when it is split (D-456's
follow-up, T-10044), and the imports that stand in the way. A one-off: delete
it when packages/platform holds only its words, names, addresses and configs.

  bin/platform-split.py              each package: files, lines, imports to cut
  bin/platform-split.py files NAME   the files that go to package NAME
  bin/platform-split.py cuts NAME    imports of NAME's files from packages that
                                     must not depend on it, as `from -> to`
  bin/platform-split.py why A B      every import from A's files to B's
  bin/platform-split.py tasks        the split's tasks, as JSON for task_new

A file is sorted by its name: the first rule that matches wins. The order is
the order to split in, importers first. A new package sits above the
existing ones (LOW), which packages/platform imports today, so files bound
for an existing package move last and take what they read of a space or an
app from their host. Run from the repo root.
"""
import collections
import json
import os
import re
import sys

ROOT = 'packages/platform'
# (package, regex on the path below packages/platform); first match wins.
RULES = [
    ('platform', r'^(browser-(session-rows|visit)|caller|instrument|cookie|seal\.|token_legacy|account-rows|consent\.|page-feedback|vocab/account|admin-nav|stages|turn-carry|space-switch|local-time|directory-(types|client|decisions|names|row|route|space|words)|routes\.|host\.|names\.|versions\.|config\.|facets\.|schema\.|vocab\.|mod\.|README|package\.json|deno\.json|(listing|installs|upstream|uptake-words)(\.|_test)|tool-reach|aim\.|agents\.|agent-page|connector-upload|vocab/agents\.|plans\.|comp\.|billing-host|spending|space-row|trial-state|plan-words|bots\.|visit-counts|fingerprint|vocab/visits\.)'),
    ('site', r'^home/|^(mascot|nunito)'),
    ('operator', r'^(operator-|updates-browser|updates-list-browser|talk-views|entry-actions|work-standing|task-rows|ask-entity|screen-(browser|pair|tools)|app-canvas|app-decision|visitor-chat|visitor-stream|visitor-tools|channel-move|phone-move|oracle-move|app-sidecar|vocab/(operator|app-canvas|screen-tools))'),
    ('release', r'^(release-(files|record|reads)\.|released|site-preview|app-(settings-tool|release\.|rerelease|tools\.|new-tool|preview-tool|ship-tool|files-tool|deploy-tool|rollback-tool|versions-tool|test-tool|tests\.|patch|starter|made|proposal|worker-(deploy|grant|modules|run|shim|upload))|draft-(choice|files|frame|merge)|written|preview\.|file-read|copy-files|local-worker\.|draft-word|cli\.)'),
    ('connector', r'^(person-said|attachment-text|app-agent\b|connector-|connected-activity|connected-work|agents|agent-guide|agent-page|agent-token|agent-consent|app-guide|guide-door|app-mcp|mcp-repl|preauth|listings|command-|app-command|tool-reach|refusal-loop|wire\.|anon|support-tools|app-tools|kit-advice|aim|file-operation|address-arguments|vocab/(agents|app-tools|command-tools|support-tools|mcp-retirement))'),
    ('identity', r'^(place|signin|signed-in|identity-|passkey|cookie|token|handoff|link\.|caller|admission|authorization|instrument|socket-bearer|site-data|grants|consent\.|attribution|account-|profile-|customer-view|skins|skin-assets|vocab/(account|attribution|registration))'),
    ('friends', r'^(sidecar-view|feedback-corner|friend|Friends|presence|located|app-friends|vocab/(app-friends|friend-tools|presence))'),
    ('billing', r'^(plan|meter|metered|budget|standing|billing|trial|comp\.|provider-credits|limit-notices|counted|model-spend|model-accounting|newcomer|space-held|referral-reward|domain-billing|vocab/(meter|use))'),
    ('member', r'^(app-session-access|invite|Invite|open-invite|sharing|people-|space-people|app-roles|app-role-|app-authority|passes|shared-view|shared-browser|owner-seats|referral|app-referral|vocab/(app-permissions|app-roles|people|referral))'),
    ('selling', r'^(sell|sale|payment|purchases|price|pricing|fee|giving|fundraising|donation|gift|service-|support-contract|embedded-payment|offer|reference-(files|probe)|space-selling|customers|vocab/(payment|purchase|fundraising))'),
    ('domains', r'^domain-'),
    ('connections', r'^(theirs|settings-drafts|connection|connections|connect-parts|integration-icons|credential|platform-credentials|vault|_client-vault|attempts|connected-mcp|machine-link|app-outbound|outbound|vocab/(connection|credential|needs))'),
    ('mail', r'^(gmail|mail-|letters|member-letters|directory-letter|outreach|owner-news|platform-news|vocab/(gmail|letters|outreach|notices)|notices-vocab)'),
    ('phone', r'^(number|numbers|consent-rows|vocab/number)'),
    ('browser', r'^(browser-|managed-browser|preview-audit|preview-fit|vocab/managed-browser)'),
    ('sandbox', r'^(workbench|launch|sandbox-tools|ship|cli-assets|shell\.)'),
    ('documents', r'^(document|library|raster-pdf|robots|vocab/library)'),
    ('blob', r'^(upload|_uploads|blob-|_client-blobs|file-metadata|metadata-effect|stream-posters|poster|space-logo|bucket|asset-bytes|app-storage|file-root|pdf-metadata|vocab/upload)'),
    ('git', r'^git-'),
    ('esbuild', r'^(app-compiler|compiler-|hashed|packs|package-files|shared-files|text-modules|toolkit)'),
    ('model', r'^(shown|model-|models-|app-model|inference|app-whose|private-model|face-input|speech-setup|raster\.|raster-draw|app-icon|vocab/models-install)'),
    ('tracker', r'^(unseen|defects|app-errors|app-recovery|refused|early-report|report-audience|interaction|_client-error|vocab/(exception|refusals)|refusals-vocab)'),
    ('visits', r'^(own-network|visit|visits|visitor\.|visitor-location|arrival|platform-arrival|funnel|firsts|facebook|meta-ads|ads|conversions|view-point|admin-visits|admin-funnel|stats-tools|vocab/(visits|stats-tools))'),
    ('gallery', r'^(gallery|shelf|app-install|app-publish|app-update-tool|app-copies|copy-rules)'),
    ('admin', r'^(admin-|census|idle-spaces|mover|graves|vocab/admin)'),
    ('dashboard', r'^(pages\.css|side-|page-parts|page-graph|page-presentation|site-header|site-nav|updates|update-|dashboard|views\.|ui\.|blockers|stamps|dates|icons|escape|toast|monogram|qr|space-pick|space-apps|space-pages|app-tile|app-actions|app-window-view|version-view|jump|directory-jump|confirm-kind|opening|app-link|vocab/(dashboard|side|space-apps|space-pages|update|waiting|blockers))'),
    ('directory', r'^(build-queue|chat-accounts|directory(?!-jump)|fence|eid-keeper|store-wake|object-hosts|named|person-lines|(wrap|kills|remake|toolkit|plan-trial)-graph|sweep|erase|running|route-memory|space-mutations|space-settings-tools|space-trash-tools|app-birth|app-address|app-list-tool|app-trash-tools|app-bindings|app-transfer|pages-vocab|vocab/(space-mutations|sweep|pages|sweep-install|serving))'),
    ('store', r'^(edit-(sync|client-path)|held\.|vocab/builder-install|csv|store-|meta\.|door|write-|parts|seed|reseed|trash|graph-trash|lent|lenses|app-(graph|vocab|effects|writes|words|read|subs|outbox|migrations)|(lower|describe|weigh|rouse|embed|lexicon|log|admit|authorship|publishing)-graph|page-query|page-wire|query-|attached|app-client|client|_client|_edit-query|release-seed|declaration|manifest|app-worker(-config)?\.|vocab/(store-tools|apps|kernel))'),
    ('serving', r'^(page-packs|install-(icons|browser)|public-site|site-validation|front|regional-route|files|woven|kept|asset-|page-script|page-copy|page-links|hosted-page|open-script|edit|hold|splash|badge|repair|still|partials|file-redirects|home-globs|home-router|ladder|worker-routes|drawing|app-file|release-(asset|file\.|update|browser|page|sheets|state|fetch|code|entry)|release\.|app-style-guide|preview-html|copy-json|copy\.js|corner|framed-draft|screen-answer)'),
    ('platform', r'.'),
]
# Packages that exist and that packages/platform imports today.
LOW = ['dashboard', 'member', 'connections', 'domains', 'mail', 'phone',
       'browser', 'sandbox', 'blob', 'git', 'esbuild', 'model', 'tracker',
       'store']
WHAT = {
    'site': 'yaks.app\'s public pages: the home page, its scenes and the brand they share',
    'operator': 'what yaks.app adds to a space\'s Operator: how words reach it and go back by each channel, whose authority they carry, its tools, its settings, and the chat beside an app',
    'connector': 'the MCP connector: a person\'s connected agents, the guide they read, commands, and what a host lends tools that work across a person\'s spaces',
    'identity': 'who is asking: sign-in by code, link and passkey, the session token and cookie, the caller of a request, and a person\'s account and profile pages',
    'friends': 'friends on yaks.app: asking and answering, presence, whereabouts, and the friends dock',
    'billing': 'what a space pays and uses: plans, trials, comps, the month\'s meter, budgets and where a space stands against them',
    'selling': 'selling through yaks.app: seller accounts, sales, purchases of priced apps, giving and fundraising, quotes and refunds',
    'documents': 'an upload read as cited pages: conversion, extraction, the index and search and the library tools',
    'visits': 'who came: visitors and bots, where a visit came from, the funnel, visit counts and telling ad networks of conversions',
    'gallery': 'publishing an app for other spaces: listings, review, installs, copies and their updates',
    'admin': 'the platform admin\'s reads: the directory census, idle spaces, graves and the store mover',
    'directory': 'the directory store: the rows of every space and app, its graph plugins and sweeps, its door, and the space and app tools',
    'release': 'an app from draft to live: drafts and what its files held, previews, compiling and deploying a release, versions and rollback, tests, and its Worker',
    'serving': 'answering a request for an app or the public site: which file answers, what is woven into its page, what a cache may keep, and the scripts every hosted page carries',
    'store': 'an app\'s Store on a host: its plugins, door, query and wire, seeds, trash and the client its pages import',
    'dashboard': 'the signed-in pages around a person\'s work: the sidebar, page parts, Updates, a space\'s Dashboard, Apps, Settings and Trash pages, and site search',
    'member': 'invitations, a space\'s People page, app roles and authority, passes and referrals',
    'connections': 'a space\'s Connections page, its sign-in doors, credential drafts and the vault',
    'domains': 'a space\'s domain pages, billing, renewal, transfer and erasure',
    'mail': 'the platform\'s letters to members and owners, outreach trials and a space\'s Gmail mailbox',
    'phone': 'a space\'s own numbers and consent to texts',
    'browser': 'browser visits for app_preview and the managed browser signed in for a space',
    'sandbox': 'a person\'s sandbox in a space: the workbench, its launcher and the tools that ship out of it',
    'blob': 'an app\'s uploads: the upload door and tools, pictures and posters, file metadata, the bucket and erasure',
    'git': 'an app\'s source as Git objects and who held each path',
    'esbuild': 'compiling a release: the deploy\'s compile step, hashed modules, packs and the toolkit an app builds with',
    'model': 'hosted model calls for an app: inference, model routes and effects, families, icons drawn from SVG',
    'tracker': 'what broke in a space\'s apps: unseen exceptions, refusals, browser reports and interaction timing',
}
NEW = [t for t, _ in RULES if t not in LOW and t not in ('platform', 'admin')]


def target(path):
    for name, rule in RULES:
        if re.search(rule, path):
            return name


def read():
    files = {}
    for d, ds, fs in os.walk(ROOT):
        ds[:] = [x for x in ds if x not in ('node_modules', 'fixtures')]
        for f in fs:
            if f.startswith('.') or re.search(r'_test\.', f):
                continue
            p = os.path.relpath(os.path.join(d, f), ROOT)
            try:
                files[p] = open(os.path.join(d, f)).read()
            except UnicodeDecodeError:
                pass
    return files


FILES = read()
IMPORT = re.compile(r'''(?:from|import)\s*\(?\s*['"](\.{1,2}/[^'"]+)['"]''')


def resolve(base, spec):
    t = os.path.normpath(os.path.join(os.path.dirname(base), spec))
    for e in ('', '.ts', '.tsx', '.js'):
        if t + e in FILES:
            return t + e


EDGES = collections.defaultdict(list)
for p, src in FILES.items():
    if not re.search(r'\.(ts|tsx|js)$', p):
        continue
    for m in IMPORT.finditer(src):
        t = resolve(p, m.group(1))
        if t and target(p) != target(t):
            EDGES[(target(p), target(t))].append((p, t))


def weight(a, b):
    return len(EDGES.get((a, b), []))


def ordered(names):
    """Importers first: each next is the one the rest import least."""
    rest, out = set(names), []
    while rest:
        best = min(rest, key=lambda t: (
            sum(weight(r, t) for r in rest if r != t) -
            0.3 * sum(weight(t, r) for r in rest if r != t), t))
        out.append(best)
        rest.discard(best)
    return out


present = {target(p) for p in FILES}
ORDER = (['admin'] + ordered([t for t in present if t not in LOW and t not in ('platform', 'admin')]) +
         ordered([t for t in LOW if t in present]) + ['platform'])
POS = {t: i for i, t in enumerate(ORDER)}


def cuts(name):
    return sorted(pq for (a, b), v in EDGES.items()
                  if b == name and POS[a] > POS[name] for pq in v)


def files(name):
    return sorted(p for p in FILES if target(p) == name)


def lines(name):
    return sum(FILES[p].count('\n') for p in files(name))


def first():
    es = sorted(pq for (a, b), v in EDGES.items() if a == 'platform' for pq in v)
    body = ['D-{design}, step 0. `bin/platform-split.py cuts platform` says this list again from the tree as it is now.', '',
            'What stays in packages/platform (`bin/platform-split.py files platform`) imports nothing else in the package, so every package split out of it can import it.', '',
            '1. For each import below, move the type or helper the stay-file reads into the stay-file (or a new file beside it that the rule in bin/platform-split.py keeps in `platform`), and have the old file re-export it so no other importer changes.',
            '2. `deno task check:types`, then `deno task test` with no paths.',
            '3. `bin/platform-split.py cuts platform` prints nothing.', '',
            f'**Imports to cut ({len(es)}), importer -> imported:**', '']
    body += [f'- {p} -> {q}' for p, q in es]
    return {'id': '$platform', 'parent': '$plan',
            'title': 'Split @yaks/platform, step 0: what stays in it imports nothing else in the package',
            'body': '\n'.join(body)}


def task(i, name):
    low = name in LOW
    home = f'@yaks/{name}'
    fl, cs = files(name), cuts(name)
    body = [f'D-{{design}}, step {i}. `bin/platform-split.py files {name}` and `cuts {name}` say these lists again from the tree as it is now.', '',
            f'**Goes to {home}** ({"it exists: grow it" if low or name == "admin" else "new: copy packages/draft for package.json, deno.json and README, add its line to packages/README.md, run `pnpm install`"}): {WHAT[name]}.', '']
    if low:
        body += [f'{home} sits below the packages that came out of packages/platform, so these files import none of them. What one reads of a space, an app or the directory it takes as an option its host lends (the way lent.ts and tool-reach.ts say what a host lends), and the config gives it. A file that needs only names, addresses, words or the directory\'s row types imports @yaks/platform, unless that makes a cycle: routes.ts imports @yaks/member, @yaks/domains and @yaks/git today, so for those three the helper routes.ts reads moves into @yaks/platform first.', '']
    else:
        body += [f'{home} imports what is left in @yaks/platform by its subpath exports; nothing left in packages/platform may import {home}.', '']
    body += ['1. Cut each import below first, inside packages/platform: the type or helper the importer needs moves down to where both can read it, or the importer takes it as an option.',
             f'2. Move the files and their tests with `git mv`, give {home} an export and a `runs` entry for each one that had one, and delete those exports from packages/platform/package.json.',
             f'3. Point every importer in packages/, workers/ and apps/ at {home}, and each `yak/*` row of packages/platform/facets.ts whose facet moved.',
             f'4. Move the section of packages/platform/README.md that describes them into {home}\'s README.',
             '5. `deno task check:types`, `deno task check:publish` (it refuses a cycle), then `deno task test` with no paths.', '',
             'Published tool names, schemas and what shipped app code imports keep answering (M-37853): an export of @yaks/platform an app in apps/ imports stays as a re-export.', '',
             f'**Imports to cut ({len(cs)}), importer -> imported:**', '']
    body += [f'- {p} -> {q}' for p, q in cs] or ['- none']
    body += ['', f'**Files ({len(fl)}, {lines(name)} lines):** ' + ' '.join(fl)]
    return {'id': f'${name}', 'parent': '$plan',
            'title': f'Split @yaks/platform, step {i}: {WHAT[name].split(":")[0]} moves to {home}',
            'body': '\n'.join(body)}


def main(argv):
    mode = argv[1] if len(argv) > 1 else ''
    if mode == 'files':
        print('\n'.join(files(argv[2])))
    elif mode == 'cuts' and argv[2] == 'platform':
        print('\n'.join(f'{p} -> {q}' for (a, b), v in sorted(EDGES.items()) if a == 'platform' for p, q in v))
    elif mode == 'cuts':
        print('\n'.join(f'{p} -> {q}' for p, q in cuts(argv[2])))
    elif mode == 'why':
        print('\n'.join(f'{p} -> {q}' for p, q in EDGES.get((argv[2], argv[3]), [])))
    elif mode == 'tasks':
        rows, last = [first()], '$platform'
        for i, name in enumerate(ORDER[:-1], 1):
            row = task(i, name)
            row['requires'] = [last]
            last = row['id']
            rows.append(row)
        json.dump(rows, sys.stdout, indent=1)
    else:
        print('step package       files  lines  imports to cut')
        for i, name in enumerate(ORDER, 1):
            kind = 'stays' if name == 'platform' else 'exists' if name in LOW or name == 'admin' else 'new'
            print(f'{i:4} {name:12} {len(files(name)):6} {lines(name):6} {len(cuts(name)):4}  {kind}')
        print('total', len(FILES), sum(s.count('\n') for s in FILES.values()))


main(sys.argv)
