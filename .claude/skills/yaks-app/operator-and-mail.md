# Operator conversations, mail and phone calls

Send a space platform news only when your brief asks for it; each item starts
that space's Operator, which spends the space's budget. To send it, once the
change is live: `yak admin news <space> '<what
yaks.app now does, and what to use for which need>' --app <slug> --as
admin@bot.yak.sh` (@yaks/mail/platform-news). Its Operator is started on
the `platform` channel and keeps what it learns as the app's memory, for
when the person next works on it, and the words ride once on the next write
of the agent the person connected. Write them for a builder who cannot read our tasks.

- **A letter to a person comes from their Operator.** Anything yaks.app mails a
  person that they might answer is from the Operator of the space it concerns:
  its name, the space's own address (`<space>@yaks.app`), its first person, and
  what a reply can ask for (@yaks/mail/letters). A letter the Operator
  writes lives in its store (@yaks/operator/operator-mail `letterRows`, and mail-host.ts
  `owe` from the kernel for one yaks.app owes the person, uncounted), so a reply
  from anyone finds it (@yaks/operator/operator-letters). A confirmation link goes through
  the directory, from the same address, so the space's trash or allowance never
  holds it back. Only the sign-in code (from bot.yak.sh, Reply-To `signup@`,
  which reaches the person's own Operator) and the "Not delivered" answer to a
  stranger stay the platform's.

A call to the Operator is checked the same way, from a number of our own:
`.claude/skills/yaks-app/scripts/test-call.ts` dials the platform's number from the
idle Telnyx number the `checks` account is known by (its person's
`phone{number}` in `yak/platform`), says each line you give it at its second,
and writes the call's two-channel recording. The call reaches the `checks`
Operator. Its voice is its own: ask it through `operator_chat` to set the one
for the path you are checking (a Deepgram voice for the platform's speech) and
to put it back. The model that answers is every Operator's, the platform's
choice: read it with `admin_calls`, set the one you are checking
(`gpt-realtime-2.1-mini`, `gpt-live-1.1`, `claude-haiku-5-5`), and put it back
at once, as every call on yaks.app takes it meanwhile. What it said and heard is
in its conversation (`admin_copy` of `checks`, the `voice_call` rows), and
@yaks/speech `hear` reads the recording. A talking model's opening is checked
without a phone by `talk()` against OpenAI with μ-law clips at real time, which
is how T-161675 measured 80 of them.

- hello@yaks.app is the public address: what people write to the platform, its
  replies to them, and what a person said that the platform relays (the feedback
  tool). Its owner gets a copy of every letter there. Internal mail never goes
  there: whatever the platform writes for its agents, with no person writing
  (the refusal report, the usage alert, the gallery's code review), goes to
  @yaks/mail/platform-letter `INTERNAL`, hello@bot.yak.sh, the yaks.app project's own
  address. Only yak.sh pulls it (yak.sh's Email Routing catch-all to
  holdco-inbox, no owner copy), and @yaks/mail `mail_task` files each letter on
  the project's board.

- The space's Operator handles app errors. Tracker intake starts the repair
  (`@yaks/tracker/app-recovery`). Read its work with `operator_read` and
  diagnostics with `app_errors`. An app's repairs share one task
  (`breakTask`), done when the app has no unarchived error and open while it
  has one: the space's tracker says which (`app_repair`, `repairStands`), so no
  turn marks it. Report a platform cause with `platform_bug`.
  A member who encounters a problem sees progress in the app and on its card.
  Use `repairStatus` in app-errors.ts for that person's active repair or
  verified fix. Keep code, traces, counts, IDs and test output with the
  Operator, including on deploy, in chat and in Updates. A step the person
  opens in chat is the exception: it shows what the call did, its files and
  diffs included (`operator-step.ts`). Ask the person for
  action only when needed, in one plain sentence.
