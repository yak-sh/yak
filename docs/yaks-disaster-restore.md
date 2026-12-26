# yaks.app disaster recovery

Do not enable the nightly copy until a throwaway-account restore has passed.
Reading a backup is not a recovery drill. The command below verifies a night; it
does not install data or authorize promotion.

1. Stop writes on the original account if it still responds. Confirm the GitHub
   witness branch is intact using an independent account and compare its head
   and exclusion tail with the last independently retained record. An erasure
   committed on Cloudflare but not yet published to the witness is not visible
   after an account loss. If the witness cannot be trusted, stop.
2. On the owner's trusted machine, use the age identity, Backblaze read-only
   application key and GitHub Contents read-only token held outside Cloudflare.
   The command prompts without echo. Give newest-to-oldest UTC dates from the
   witness, not versions from a Backblaze listing.

   ```sh
   deno run --allow-net packages/backup/verify-night.ts <B2-origin> <bucket> <prefix/> <owner/repo> <branch> <UTC-date> [older-dates...]
   ```

3. Provision a separate account with fresh Store and Builder namespaces, R2
   buckets, D1 vault, dispatch namespace, and workbench namespaces. Keep DNS,
   routes, incoming mail, queues, billing, model access and provider credentials
   disconnected. Do not deploy normal entry points against a partly imported
   account. Identify the matching source commit using a record retained outside
   Cloudflare; the current inventory records format compatibility, not the
   precise deployed commit.
4. The platform staging interface is `stagePlatform` in
   `@yaks/platform/restore`. It requires a host that reserves an empty target,
   stages store imports and files privately, applies directory and store
   exclusions, cleans Git and advances the exclusion outbox. The concrete
   Cloudflare restore host and promotion path are not implemented. Do not upload
   raw backup entries in place of that host. SQL/KV import via `restoreObject`
   returns the recorded alarm time without arming it; a failed import must be
   discarded, not retried over partial data. Import vault rows only after
   filtering erased owners and ciphertext digests, under the `VAULT_KEY` from
   `vault/yak`. Do not import old provider or account bindings blindly. Match
   the stored salt and verify handles with fixture credentials.
5. Before any promotion, rebuild app Worker releases and account-specific
   bindings, verify a fresh kernel and an Operator without external services,
   compare rows and file bytes with the fixture, and reconcile all pending work
   with provider receipts. Mail, payments and model requests may have completed
   after the cut; do not replay them from a pending row alone. Repeat the check
   with a corrupted part, a missing version and an expired root. Keep traffic
   and alarms off until these checks pass and the witness tail is rechecked.

## Data not restored

- App-owned Durable Object classes start empty. Platform `Tracker` and `Wire`
  records are not copied. Neither are `Chats`, `Outlast`, `Repl`, or `Room`.
  Serving copies and search indexes need to be rebuilt.
- Only current owned workbench archives are copied. `yak_vault_trash` is not
  copied: a replaced or deleted credential cannot be recovered from its trash.
- Derived platform assets and source maps, temporary browse replies, staging
  data and unfinished uploads are not copied. The backup preserves neither
  Cloudflare account configuration nor the dispatch namespace's Worker binaries.

## Erasure gaps

A restore must not serve until it has purged the directory and affected store
rows and their saved copies; cleaned an erased app out of surviving Git packs
and objects; omitted erased workbenches, visits and credentials; and removed
shared files no surviving app or Git history needs. An individual upload erase
for an app born after the directory cut may not have a staged app record to
locate its upload prefix. Inference receipts and artifacts are copied because
live erasure does not delete them. A witnessed erasure is not proof that the
restore has applied it. Do not claim these cases are covered by the verifier.
