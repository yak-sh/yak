# yaks.app disaster recovery

This is the path from a lost Cloudflare account to a serving platform in a new
one. It has been tested in memory only. Do not enable the nightly copy in
production until a night of staging (`yaks.fyi`), which holds only test data,
has been restored into a throwaway account (T-11535). Give staging a bucket
prefix, witness branch and recovery key of its own.

The new platform is **held** from its first deploy: with the Worker variable
`RESTORE=on` it serves no page, takes no mail or queue batch, runs no alarm or
effect, bills nothing and calls no model. It answers only the restore command.
Removing that one variable is the **promotion**.

## 1. Stop the source and check the witness

1. Stop writes on the original account if it still responds. Write down when it
   stopped, in UTC. If you can't tell, use the time you run step 4.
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

## 3. Create the account and deploy it held

1. Create a Cloudflare account with Workers Paid, Workers for Platforms, R2, D1
   and Containers. Add the `yaks.app` zone, but leave the domain's nameservers
   where they are.
2. Create, empty, what the `wrangler.toml` files under `workers/` name: the R2
   buckets, the `yak-vault` D1 database, the `OAUTH_KV` namespace, the queues
   and the `yak-apps` dispatch namespace. Put the new `account_id`,
   `database_id` and KV `id` in those files.
3. In `workers/yak/wrangler.toml`, set `RESTORE = "on"` under `[vars]` and
   `workers_dev = true`. The Store and Builder hosts take the variable from
   there.
4. Give the `yak` Worker a new random secret named `RESTORE_KEY`. Add no
   provider, payment or mail key yet.
5. Run `deno task deploy:yak`. Check that the Worker's `workers.dev` address
   answers `503 This platform is being restored.`

## 4. Restore the night

From the same checkout, with a new empty directory on an encrypted disk:

```sh
deno run -A bin/restore-yak.ts <workers.dev origin> <account-id> <vault-database-id> <private-directory> <when-the-source-stopped|now> <B2-origin> <bucket> <prefix/> <owner/repo> <branch> <UTC-date> [older-dates...]
```

It asks for the keys from step 1, the `RESTORE_KEY`, and a Cloudflare token with
D1 Edit on the new account. It stages the night on this machine, removes what
was erased since, and then lists what each store still owed when it was copied:

- `effect`: a letter, payment, model call or other background run not finished
- `call`: a tool call not answered
- `wake`: a schedule due before the source stopped

**Any of these may have happened after the copy, so none is run again.** Compare
the list with the providers' own records (Resend, Stripe, the phone and model
providers) and save it. Typing `settle` marks the runs failed, ends the calls as
interrupted, moves recurring wakes to their next time and clears the others.
Then the stores go in, followed by the vault and the workbenches. Any other
answer installs nothing.

The list can name problems to fix after promotion:

- _Missing from this night_: a store that could not be copied, with the reason,
  or a file already gone from its bucket. Everything else is restored, and an
  app or Operator without its store starts empty. To get it back, decline and
  run the command again with only an older date that has it.
- _App … needs a space_: the app had moved out of a space that was erased. Give
  it one.
- _the erased person was alone in …_: the restore passes over the night. An
  erased person was the last member of a space that wasn't erased, and somebody
  must decide who owns it before that night can be used. Where other members
  remain, one of them becomes the owner without being asked.
- Domains bought by an erased space stay with one of its remaining owners. With
  none left, the order belongs to nobody. Review those before they renew.

If the command fails after `settle`, some stores may be filled. Delete the
account's Durable Objects, buckets' contents and vault rows, or start in another
account. Don't run it again over a partial import.

## 5. Put the platform's own keys back

The command leaves `worker-keys.age` in the private directory. It is encrypted
to the recovery keys. Open it with the age identity on the trusted machine
(`age -d -i <identity-file> worker-keys.age`) and set the new Worker's secrets
from the names under `worker`:

- `VAULT_KEY` and `SESSION_SECRET` must be the original values. Without the
  first no stored key opens; without the second everyone is signed out.
- Account tokens (`CF_WORKERS_TOKEN` and other `CF_*`) must be new ones for the
  new account.
- Keys for payment, mail, phone and model providers work as they were, unless
  the provider was suspended too. Setting them is safe while the platform is
  held.

Delete the directory's files afterwards.

## 6. Promote

Before promoting, read the witness's erasure tail again. If it has moved since
step 4, restore again into an empty account.

1. Remove `RESTORE` and `workers_dev = true`, and deploy again from the same
   commit. This ends imports and starts service in one step.
2. Delete the `RESTORE_KEY` secret.
3. Before moving DNS, send a request to the new account for the home page, one
   app and one space's Operator, and compare what they show with the night.
4. Move the domain's nameservers, then Email Routing, the providers' webhooks
   and phone numbers. Deploy `workers/tracker` so failures are heard.

Then, without anyone asking:

- **App workers.** The dispatch namespace starts empty. The directory was left a
  request for each live app that had a worker, and compiles each again from its
  restored release. Until its turn, that app's pages load but its worker doesn't
  answer. An app's D1, R2 and Vectorize resources are made again, empty.
- **Alarms.** No recorded alarm is set. The directory knows when each store's
  next wake is due, and its hourly check has the store set its own alarm. Each
  store reports once that it had lost its alarm; that is expected here.
- **Owed runs.** To run one that the provider's records show never happened, use
  `store_effect_retry` on that store with the run's id as `of`. Never retry a
  whole handler.

Only then move main's deploys to the new account and turn the backup on there.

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
- A saved browser sign-in or phone account key that its owner removed: these are
  erased from the vault without a record. A browser sign-in expires within seven
  days of being saved.
- The conversations and other rows an erased person left in the Operator of a
  space that stays: live erasure keeps them too.
