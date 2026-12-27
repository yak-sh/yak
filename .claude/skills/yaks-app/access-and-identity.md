# Access, attribution and retained data

Nothing an agent does erases a person's app or space, the demo space and test
accounts included. A delete goes to the trash, dated 30 days on
(`trashed{until}`, @yaks/store/trash-expiry), and the daily sweep erases it
once that date has passed, or the person sooner through the shared confirmation
page. What a sweep trashed has no date and is kept. An app already in the trash
releases its slug; a restore whose old slug was taken gets a free numbered slug
and tells the person. Shared names (space slugs, phone numbers, domains and
hostnames) stay held in the trash. A trash full of old apps is fine to leave
there. A bot account's letters (`yourname@bot.yak.sh` and the other
`@bot.yak.sh` owners) land where an agent can read them, and an erase link in
one is still a person's to press, never an agent's. When a reply or a recording
mentions the trash, the words are what to fix, never the trash.

## People's things

The platform is where other people keep what matters to them, and these follow
from that:

- **Access fails closed.** A missing or unknown mode reads as private
  (packages/member/words.ts `mode()`), and the directory reports an app row with
  none. A default that opens something is a leak waiting for a stale row.
- **Finding a screenshot's source.** A screenshot names a person's conversation, and the search for it stays inside that person's own spaces: list the spaces they are a member of (`member` rows with `member.person` set to them), search those, and stop at the first match. Never read another person's conversation or store to find it, even when a wider search would be quicker.
- **An agent is an actor of its own** (M-31958). A connector's token or the
  CLI's grant is held by an agent writing for the person (@yaks/connector/connector-door sets `agent`,
  the client's name), so the apps it makes and the deploys it puts live are
  stamped `by` its `acts_for{person}` row (instrument.ts `agentEid`, session.ts
  `acting`), its session in `via`, never as the person's own act. What it says
  to an Operator (operator_chat, the conversation tools) is the agent's words
  in the person's conversation (build-door.ts `storeDoor`), so recall never
  quotes it as theirs. The Operator's own acts stand as the space, named by
  its Operator on every page and as the author of a release's Git commit
  (stamps.ts `writerName`).
- **A guest writes through a vouched via**, with no person (`session.ts`). The
  same cookie holds the browser before sign-in and the person after it.
  `attribution.ts` follows directory receipts to fill missing authors in each
  app, preserving the original stamps. Analytics never receives this identity.
- **Stored pace is per entity, component and vouched via** (`member/pace.ts`),
  with durable `_pace{writes}` clocks. Signing in keeps its browser clock;
  different entities and instruments don't hold one another up. Writes with no
  via share one clock on that entity's component.
- **What people hold keeps working** (M-37923): sign-ins, links, tokens, tickets
  in an inbox. The owner, verbatim: "signing everyone out is not acceptable if
  it could be avoided. same goes for all other tokens". A change to how they are
  made migrates them.
- **Input is precious** (M-59093). The owner, verbatim: "everything they input
  into a computer is precious and should be preserved". A draft, an unsent
  message or a form gets no short lifetime.
