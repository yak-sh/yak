# Sync and multi-server designs

The old harness project (not `@yaks/harness`) built signed peer sync for one
owner on a private network, and a second daemon never ran. Its costs are here
so a proposal can be weighed against a number.

Multi-server is wanted. Jeff, 2026-08-03, verbatim (E-12613):

> I don’t plan on having tasks-v2 be single server forever, but I also don’t
> want our new thing to implode under the weight of the crazy crypto stuff
> harness got trapped in.

and 2026-09-25 (M-39645):

> assume that "the graph" is global and boundless, hence UUIDs. the goal will be
> to converge towards a p2p (CRDT perhaps) sync model. this is part of why we
> had a journal.

The threat model chooses the architecture. Today the servers that hold the graph
are ours. Replicating from a graph someone else runs would change that, and
would reopen these choices, starting with signatures.

## Questions for a proposal

- **What has happened that needs it?** Harness spent 31% of its commits and
  about 21% of its source on sync it never used. One transport ever ran, and its
  one multi-device use, a phone, produced only incidents.
- **What does an operator have to learn?** Of about 55 terms in harness's
  glossary, 39 were cryptography or distributed systems, and the words the owner
  had to type (enroll, quarantine, root signer, sync credit) were never defined.
  A design that adds more than a noun or two for an operator costs too much.

## Mechanisms to avoid

Figures were measured on harness's source on 2026-08-03. Each task has the
detail.

- **Hashing an entity's editable data into its eid** (T-12646): 1,911 lines of
  migration source, about 700 of tests and 260 of a 926-line design, all to
  replay a development journal whose references could not be rewritten. Our eid
  is a UUID, or a hash of something fixed: a commit's SHA, a blob's bytes, an
  `identity` property (`packages/graph/identity.ts`).
- **Signing every write** (T-12650): about 1,744 lines of source, 330 more in 33
  other files, 3,100 of tests and 4,739 of design and review prose, plus an
  async write path and a key pasted into each browser. It prevented no attack.
  The channel identifies the writer: sign-in on yaks.app, a provider's signature
  on its webhooks (`@yaks/hook`).
- **A causal DAG as the replication unit** (T-12664): about 3,960 lines of
  design, source and tests for a 1,225-line admission gate, with stores for
  pending, quarantined and rejected events. Our journal orders batches by `seq`,
  and a batch names no parents.
- **Judging history again on replay** (T-12681): every boot ran the whole
  journal through the current rules. A code change and a config edit each
  stopped a daemon from starting (in one case 2 events poisoned 258 others), and
  two journals were thrown away. Replay applies what was recorded. This bears on
  D-381 (approved, not built), where the log is the only stored truth.
- **Enrollment before your own tools connect:** it stranded the phone, stopped
  the TUI on any box with an enrolled browser and caused a reload storm.
- **Consensus or quorum:** no cost was measured for this one. D-424 (approved,
  not built) reads from every host and writes to one, so no two graphs have to
  agree. A design that needs them to should first ask who owns the data.

## What we have, and how harness failed at it

- **Permissions.** Harness designed a capability layer three times (750 lines)
  for one trusted owner and wrote no code. yaks.app has other people, so
  `@yaks/member` holds memberships, grants and access modes and checks them
  inside `apply()`.
- **Keeping writes that haven't applied.** Harness's held events multiplied
  journal writes 100 times and recorded 296 rejections with no reason for any.
  The `@yaks/sync` outbox keeps a pending or refused write, so it isn't lost,
  with the refusal's name and message, and resends a refused one only on retry.
- **Merging.** Harness's union CRDT kept one writer's whole document when two
  had edited different fields. Here `$was` refuses a stale write per property,
  and a branch merge is three-way per property, with conflicts left for a person
  to pick (`packages/journal/merge.ts`).
- **CRDTs** are open: see M-39645 above, and D-381 allows a text CRDT later.
  Jeff rejected one Automerge design (D-379, 2026-10-16: "automerge design is
  rejected, btw"), so read it and its comments before proposing another.
