# @yaks/backup

Portable primitives for writing encrypted backup parts and restoring them by
immutable destination version. `backup()` consumes source entries as streams,
seals bounded parts to age recipients, writes an encrypted inventory, then
publishes the root and records it through an independent anchor. `restore()`
checks the anchor, exact versions, ordering, digests, counts and source identity
before yielding each entry.

The caller owns compression, recipient authorization, expiry policy, provider
storage and the independently protected anchor. This package never chooses a
platform or retains a whole source stream. Plaintext part memory is bounded to 4
MiB; inventory pages are bounded to 4 MiB before encryption.
