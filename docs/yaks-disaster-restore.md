# yaks.app disaster recovery

Use this runbook to recover yaks.app data to a Linux directory when the source
Cloudflare account is suspended or lost. You need the Backblaze backup, its
GitHub witness, and an owner's recovery identity. You do not need access to
Cloudflare or a new Cloudflare account. See the
[vault-only procedure](../packages/connections/README.md#exports) if you only
need to recover credentials.

**It recovers the data only. Serving yaks.app from the restored directory isn't
built yet (T-12346).** Until it is, people's apps and files are safe and
readable, but nobody can sign in or open them.

The December 31, 2026 staging backup was restored to Linux without Cloudflare
access (T-11535). Staging uses a separate Backblaze bucket prefix, GitHub
witness branch, progress bucket and recovery identity. This drill did not
restore production data or test serving from the recovered directory.

## 1. Stop the source and check the witness

1. Stop writes on the original account if it still responds. Write down when it
   stopped, in UTC. If you can't tell, use the time you run step 3.
2. Using an account independent of Cloudflare, confirm that the GitHub witness
   branch is intact: its history must contain the last head recorded outside
   GitHub, and its last erasure must be no lower than that record's.
   [Where the witness's head is recorded](#where-the-witnesss-head-is-recorded)
   says how to read the record. If the branch can't be trusted, stop. See
   [Backup witness recovery](../workers/yak/README.md#backup-witness-recovery).
3. On a trusted machine, have ready the age identity, which only the `yak`
   space's owners hold. Then sign in to Backblaze and make a read-only key for
   the bucket, and sign in to GitHub and make a Contents read-only token for the
   witness repository. Neither is kept anywhere beforehand. Those sign-ins must
   not depend on mail or DNS in the lost account.

### Where the witness's head is recorded

The box (yak.sh) keeps this record once `~/.yak/yak.json` lists `@yaks/backup`
with its `witness`
([setup](../packages/backup/README.md#following-the-witness)). It is not listed
yet, so there is no record: add it before turning the nightly copy on (T-11697).

Once listed, the box reads the branch every ten minutes and keeps its last good
head and erasure number in its own graph, `~/.yak/yak.db`. The witness's write
key can't change that record. On the box:

```sh
yak graph query '.backup_witness ?updated'
```

`head` is the commit, `through` is the last erasure, and `updated.at` is when
either last changed. If the branch is rewound, rewritten or deleted, or its
erasure number falls, the record stays as it was and the tracker gets a bug. A
change made in the last ten minutes may not be recorded yet.

- **The box is lost but its Cloudflare backup still answers.** The record is in
  the box's nightly backup, up to a day old. `bin/backup restore <new-dir>`
  fetches it. That backup is in R2, in the same Cloudflare account as yaks.app.
- **The box and Cloudflare are both unavailable.** The record can't be read. The
  repository's Activity page on GitHub is then the only evidence: look for force
  pushes, deleted branches and commits that aren't `Record backup evidence`. It
  can't show everything the record would, so the platform's owner decides
  whether to go on.

## 2. Verify a night and check out its commit

```sh
deno run --allow-net packages/backup/verify-night.ts <B2-origin> <bucket> <prefix/> <owner/repo> <branch> <UTC-date> [older-dates...]
```

Give dates from the witness, newest first, not from a Backblaze listing. The
command asks for each key without showing it, reads every part, installs
nothing, and prints the commit that wrote the night.

Check out that commit in a clean clone. The restore refuses a night written by
another commit, because the stores' schema has to match. If the night says
`unknown`, the platform could not read its own version that night: use the
commit serving at that time from main's history, and expect to check the result
closely.

## 3. Restore the night

Use a Linux machine with Deno, Git, pnpm and an encrypted disk. The restored
stores and files are not encrypted by the restore itself. The disk needs room
for the files once and the stores twice, because each store is staged beside the
directory before it is kept.

From the checkout of step 2, after `pnpm install`:

```sh
deno run -A bin/restore-yak.ts <new-directory> <when-the-source-stopped|now> <B2-origin> <bucket> <prefix/> <owner/repo> <branch> <UTC-date> [older-dates...]
```

The directory must be new or empty. For a night of staging, put `APEX=yaks.fyi`
before the command so Git history lookup uses the staging space origins.

It asks for the keys from step 1 and nothing else. It passes over a night that
is damaged or expired and tries the next date. An intact night that records a
missing store or file is eligible. The command stages the night, removes
recorded erasures since its cut, and lists what each store still owed when it
was copied:

- `effect`: a letter, payment, model call or other background run not finished
- `call`: a tool call not answered
- `wake`: a schedule due before the source stopped

**Any of these may have happened after the copy, so none is run.** Compare the
list with the providers' own records (Resend, Stripe, the phone and model
providers). Typing `settle` marks the runs failed, ends the calls as
interrupted, moves recurring wakes to their next time and clears the others.
Then the night is kept in the directory. Any other answer leaves the directory
empty.

The list can name problems to fix before the data is served:

- _Missing from this night_: a store that could not be copied, with the reason,
  or a file already gone from its bucket. Everything else is restored. To get it
  back, run the command again into another directory with only an older date
  that has it.
- _App … needs a space_: the app had moved out of a space that was erased. Give
  it one.
- _the erased person was alone in …_: the restore passes over the night. An
  erased person was the last member of a space that wasn't erased, and somebody
  must decide who owns it before that night can be used. Where other members
  remain, one of them becomes the owner without being asked.
- Domains bought by an erased space stay with one of its remaining owners. With
  none left, the order belongs to nobody. Review those before they renew.

If the command fails, it empties the directory. If it is killed, delete the
directory and any `restore-…` directory beside it, then start again. A directory
without `restore.json` is not a whole restore.

## 4. Read the result

The command then reads the directory back: it opens every store, compares every
file with its SHA-256 digest, finds every workbench's archive and opens every
credential. It prints how many of each it read and names anything that failed,
and exits with status 1 if anything did.

The directory holds:

| path                               | what it is                                                                                         |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| `restore.json`                     | the night, its commit, which file is which store, what was missing and what was owed               |
| `stores/<n>.db`, `stores/<n>.json` | each store's SQLite database, and the keys and alarm time kept beside it                           |
| `files/blobs`, `files/blobs.db`    | uploaded files, app releases, Git histories and workbench archives, by digest, and the key of each |
| `files/model-receipts`, `.db`      | the records of hosted model calls, kept the same way                                               |
| `workbenches.json`                 | each workbench's current archive                                                                   |
| `vault.json`                       | people's credentials, each still encrypted                                                         |
| `worker-keys.age`                  | the platform's own keys, `VAULT_KEY` among them, still encrypted to the recovery keys              |

Only the user who ran the command can read any of it. No alarm is set.

`age -d -i <identity-file> worker-keys.age` opens the platform's keys. A
platform serving this data needs the original `VAULT_KEY` and `SESSION_SECRET`:
without the first no stored credential opens, and without the second everyone is
signed out.

Before anything serves the directory, read the witness's erasure tail again. If
it has moved since step 3, restore again into a new directory. For a drill,
compare the restored fixture rows and the files' sizes and SHA-256 digests
against values recorded before the copy. Check that the missing store is
reported and that any app and file erased after the night are absent. Delete the
restored directory and any remaining scratch files when the drill ends.

## Data not restored

- App-owned Durable Object classes start empty, as do an app's own D1 databases,
  R2 buckets and Vectorize indexes.
- Platform `Tracker` and `Wire` records are not copied. Neither are `Chats`,
  `Outlast`, `Repl` or `Room`. Serving copies and search indexes are rebuilt.
- Connected assistants must connect again: their OAuth grants are in `OAUTH_KV`,
  which is not copied.
- Only current owned workbench archives are copied. `yak_vault_trash` is not: a
  replaced or deleted credential cannot be recovered from its trash.
- Derived platform assets and source maps, map tiles, temporary browse replies,
  staging data, unfinished uploads and the reference photos of book orders are
  not copied. The backup holds neither Cloudflare account configuration nor the
  dispatch namespace's Worker binaries.
- Everything written after the copy began is lost.

## Erasures a restore can miss

The restore removes recorded erasures from rows, history, saved copies, Git,
vault, workbenches and files. It cannot remove these:

- An erasure committed on Cloudflare but not yet sent to the witness when the
  account was lost.
- An upload erased on its own from an app created after the directory was
  copied, whose files may have no app record to find them by.
- Model calls that used something erased while its app remains, such as one
  upload: live erasure keeps them too. Erasing the app or space removes them.
- The conversations and other rows an erased person left in the Operator of a
  space that stays: live erasure keeps them too.
