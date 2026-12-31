## Monthly email limits

Email is metered in both directions per calendar month. Apps share their space's
allowance, and each space has its own, free or on a paid plan.

The limits are in the plan table at <https://yaks.app/pricing>. Read them there,
not from a page that copies them, including this one. `app_list` reports how
many emails each space has counted against its allowance this month, and when it
is near or at the limit.

Only sending stops at the limit. Email sent to the app is stored however many
the space has used, and is counted like any other, because refusing it on
arrival would lose the sender's message rather than limit the app. So the inbox
keeps receiving past the limit; only sending waits for the 1st of the month.

Over the limit, an email is not sent: it is marked on the entity as
`bounced{reason}`, the same way as a provider's own refusal, so nothing is lost
and the email can be sent again next month. The reason is the same message every
limit on yaks.app uses: what the limit is, and where the plans are listed. It
never includes a checkout link; the person pays on a page they open themselves,
signed in. Repeat what the tool reported, and offer to delete or slow down
rather than guessing at a number.
