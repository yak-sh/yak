// The stored shapes this code reads, for `yak admin deploys`.

/** The stored shapes this code reads, each named by the pass that moved stores
 * into it, read per commit by `yak admin deploys`: a rollback across one would
 * serve rows the build before it cannot read. One-time passes leave their names
 * after their rules are deleted. A retained capability such as app lenses also
 * names the first shape its rules can produce, even though only declaring apps
 * move. Code without the name is code from before it could read that shape. */
export let BOUNDARIES = [
  'yak/store/credential-drafts/1',
  'yak/store/directory-index/1',
  'yak/store/operator-memory-owners/1',
  // How an Operator uses a person's own numbers, and whom each text was sent
  // for, in @yaks/phone's words (@yaks/operator/phone-move, T-11479).
  'yak/store/operator-phones/1',
  // The lines of an Operator's voice calls in @yaks/session's `voice_call`
  // (@yaks/operator/call-move, T-11518).
  'yak/store/operator-calls/1',
  'yak/store/operator-chat-words/1',
  'yak/store/directory-phone/1',
  'yak/store/phone-provider/1',
  // The directory's file left `yak/platform` for a new object, and only code
  // holding relocate.ts hands a request on from the rows left behind.
  'yak/store/directory-relocated/1',
  'yak/store/session-sending/1',
  'yak/store/session-sending/2',
  'yak/store/exception/1',
  'yak/store/git-repositories/1',
  'yak/store/git-commit/1',
  'yak/store/platform-words/1',
  'yak/store/dead-mail-inbox/1',
  'yak/store/lens/1',
  'yak/store/lens-contract/1',
  'yak/store/lens-view/1',
  'yak/store/interruption-contract/1',
  'yak/store/interruption-contract/2',
  'yak/store/interruption-contract/3',
  'yak/store/interruption/1',
  'yak/store/interruption/2',
  'yak/store/interruption/3',
  'yak/store/interruption/4',
  'yak/store/builder-takes/18',
  'yak/store/builder-takes/19',
  'yak/store/refusal/1',
  'yak/store/refusal-imported/1',
  'yak/store/packages/1',
  'yak/store/home/2',
  'yak/store/former/3',
  'yak/store/serves/4',
  'yak/store/handle/5',
  'yak/store/filed/6',
  'yak/store/tool/7',
  'yak/store/args/11',
  'yak/store/for/12',
  'yak/store/build_of/13',
  'yak/store/output_of/14',
  'yak/store/vale-creature-prompt/16',
  'yak/store/vale-figure-prompt/17',
  // Each declaration branches say kept once (store-schema.ts `gather`): code
  // before it reads no branch's words from the slots that name them.
  'yak/store/branch-words/1',
  // The directory's `written` rows, which drafts and file histories became
  // (written.ts).
  'yak/store/written/1',
  'yak/store/session-imported/1',
  // Every space's handle (D-131924).
  'yak/store/space-store/1',
  // Every custom integration's owner (T-132635).
  'yak/store/integration-owner/1',
  // Every space's Operator's name (T-137432).
  'yak/store/operator-name/1',
  // No space keeps an empty plan, comped, budget or starter a hold gave it
  // (T-141144).
  'yak/store/hold-empty/1',
  // Every space's connected account is `seller`, not `stripe` (T-142134).
  'yak/store/seller/1',
  // Every space's $49 plan is Pro (T-151637).
  'yak/store/pro-plan/1',
  // Every app-store entity a personal, inherited or `readers` component
  // bears keeps its privacy, and a person's read is screened by it
  // (@yaks/member/privacy-move, T-156154).
  'yak/store/privacy/1',
  // Every letter a form wrote, and the address it went to, is kept to the
  // app's editors (form-mail-move.ts, T-157871).
  'yak/store/form-mail/1',
  // Every phone row text sign-up created is kept to the app's editors
  // (T-159292).
  'yak/store/form-phone/1',
  // Every address only a letter names is kept to the app's editors, as the
  // letter is (T-159245).
  'yak/store/recipient/1',
  // Every person and relation a sign-up created is kept to the app's editors
  // (form-guest-move.ts, T-159339).
  'yak/store/form-guest/1',
  // What is featured is the platform's `featured` mark, never an
  // integration's own property or the home pages' list (T-160642).
  'yak/store/integration-featured/1',
  'yak/store/demo-featured/1',
  // The directory's and the git store's numbers hold their letters
  // (T-164365).
  'yak/store/number-letter/1',
  // Every keyed write a store's log holds is kept under its writer's name for
  // its key (@yaks/api/log `rekey`, at a store's wake, T-166122).
  'yak/store/write-receipt-keys/1',
  'yak/store/app-draft/1',
  // An app store that made a branch keeps versions and requires @yaks/journal
  // (config.ts `versions`); code before it drops the journal it reads them by.
  'yak/store/versions/1',
  // What an Operator's conversation raised is @yaks/session's `escalation`
  // (@yaks/operator/operator-escalation-move, T-9704).
  'yak/store/operator-escalation/1',
  // A conversation's summaries name the person they are (`works_for`), and
  // code before it neither writes nor reads that
  // (@yaks/operator/operator-summary-move, T-9969).
  'yak/store/operator-summary/1',
  // What an Operator session works with is in words any session shares, and
  // code before it reads only `operator_session`
  // (@yaks/operator/operator-session-move, T-9709).
  'yak/store/operator-session/1',
  // How words came to an Operator is an item's `operator_arrival`, and code
  // before it finds the older ones only as `operator_request`
  // (@yaks/operator/operator-request-move, T-9996).
  'yak/store/operator-request/1',
  // Every space born before the starter became $20 keeps the $100 it held
  // (T-1313).
  'yak/store/starter-kept/1',
  // Every model call's hold made before holds expired expires an hour after
  // it was made, at nothing (T-2199).
  'yak/store/hold-expiry/1',
  // and every lent call's hold made before those expired too (T-7498).
  'yak/store/hold-expiry/2',
  // Every ask names the instructions it sent by their told row, kept once per
  // text, and an Operator's asks kept before are moved to it (operator-told-move.ts,
  // T-1617).
  'yak/store/session-told/1',
  // Every space on the Pro plan before it gave a one-time grant is given it
  // (T-2445).
  'yak/store/pro-grant/1',
  'yak/store/trial-comp/1',
  // Every message between friends says when it was sent (mover.ts, T-5735).
  'yak/store/knock-at/1',
  // A space's mailbox is one of its Gmail connections.
  'yak/store/gmail-mailbox-connection/1',
  // How a connection stands is computed, never stored.
  'yak/store/connection-status/1',
  // A preview link never expires (T-9157).
  'yak/store/preview-until/1',
  // A saved deletion keeps a pooled text's address (@yaks/sqlite/trash
  // `$text`); code before it would restore the row without the text (T-10125).
  'yak/store/trash-text/1',
  // What was in the trash is dated (T-10738), and code
  // before it would restore a thing whose erasure has begun.
  'yak/store/trash-date/1',
  // Each release's vocabulary and tool list kept once, by its hash
  // (store-schema.ts `text-of:`); code before it reads neither (T-11316).
  'yak/store/release-texts/1',
  // What an entity holds is its archetype pointer's to say, and history keeps
  // only what it lost (@yaks/sqlite history-shapes.ts); code before it reads a
  // past with those components missing (T-11318).
  'yak/store/history-lost/1',
  // The directory's journaled values are versions (@yaks/directory
  // journal-move.ts); code before it reads a later change without its value
  // (T-10253).
  'yak/store/journal-versions/1',
  // A sandbox's snapshot can be a whole archive and the changes after it
  // (@yaks/sandbox/recovery); code before it restores or backs up only one
  // archive of them (T-13036).
  'yak/store/sandbox-chain/1',
]
