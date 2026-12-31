// The directory's store words, beside platformDoc's.
import { type VocabDoc } from '@yaks/vocab'
import { mcpRetirementDoc, sweepDoc } from './sweep-vocab.ts'
import { appPermissionsWords } from '@yaks/member/app-friend-permissions'
import catalogJson from '@yaks/connections/vocab/catalog.vocab.json' with {
  type: 'json',
}
import bindingJson from '@yaks/connections/vocab/connection-binding.vocab.json' with {
  type: 'json',
}
import proposalJson from '@yaks/platform/vocab/app-proposal.vocab.json' with {
  type: 'json',
}
import useJson from '@yaks/billing/vocab/use.vocab.json' with { type: 'json' }
import servingJson from './vocab/serving.vocab.json' with { type: 'json' }
import referralJson from '@yaks/member/referral.vocab.json' with {
  type: 'json',
}
import purchaseJson from '@yaks/selling/vocab/purchase.vocab.json' with {
  type: 'json',
}
import previewJson from '@yaks/platform/vocab/preview.vocab.json' with {
  type: 'json',
}
import presenceJson from '@yaks/platform/vocab/person-presence.vocab.json' with {
  type: 'json',
}
import gmailMailboxJson from '@yaks/connections/vocab/gmail-mailbox.vocab.json' with {
  type: 'json',
}
import needsJson from '@yaks/connections/vocab/needs.vocab.json' with {
  type: 'json',
}
import sweepInstallJson from './vocab/sweep-install.vocab.json' with {
  type: 'json',
}
import { directoryMembership } from '@yaks/member/directory'
import directoryJson from '@yaks/platform/vocab/directory.vocab.json' with {
  type: 'json',
}
/** The directory's words: its own, with the roster's from @yaks/member. */
export let directoryDoc: VocabDoc = {
  ...directoryJson as VocabDoc,
  $defs: { ...directoryJson.$defs, ...directoryMembership },
}
export let useDoc: VocabDoc = useJson as VocabDoc
// How the directory serves an app, in words no app's manifest needs kept
// from it: they only ever sit on the directory's own app and deploy rows.
export let servingDoc: VocabDoc = servingJson as VocabDoc
// A person's own invite to yaks.app (referral.ts, D-136811): words only the
// directory keeps, about people, so no app's manifest needs them kept from it.
export let referralDoc: VocabDoc = referralJson as VocabDoc
// A space's purchase of a priced app (./purchases.ts, D-464). An app may name
// a command `purchase` of its own, so the word is not kept from manifests.
export let purchaseDoc: VocabDoc = purchaseJson as VocabDoc
// A draft's preview link (@yaks/platform/preview, @yaks/release/app-preview):
// the short random code its address carries, `/<app>/~<code>/`, and what the
// link opens, as whom and until when. The code is the credential; deleting
// the row revokes the link.
export let previewDoc: VocabDoc = previewJson as VocabDoc
// The setting lives on a person in the directory. Apps can declare their
// own presence components for live cursors and other page activity.
let presenceDoc: VocabDoc = presenceJson as VocabDoc
export let docs: VocabDoc[] = [
  appPermissionsWords,
  directoryDoc,
  proposalJson as VocabDoc,
  bindingJson as VocabDoc,
  catalogJson as VocabDoc,
  presenceDoc,
  gmailMailboxJson as VocabDoc,
  // What a space must set up, asked for by whoever needs it, and the
  // asker's directions (./blockers.ts).
  needsJson as VocabDoc,
  previewDoc,
  purchaseDoc,
  referralDoc,
  sweepDoc,
  mcpRetirementDoc,
  useDoc,
  servingDoc,
  // The release's start-up work that seeds the schedules (./schedules.ts).
  sweepInstallJson as VocabDoc,
]
