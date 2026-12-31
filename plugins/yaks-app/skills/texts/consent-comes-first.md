## Consent comes first

Nobody is texted who has not agreed. A text to a person with no `sms_consent` is
bounced, never handed to a carrier, with the reason that they have not agreed to
texts.

Ask for the number with a checkbox the person ticks, beside words that say what
the app will text them, how often, and that they can reply STOP. Keep those
words as `consent`. Do not tick the box for them, and do not treat a number
given for another reason, such as an order form, as consent.

When the person replies STOP (or END, CANCEL, UNSUBSCRIBE, QUIT, STOPALL), the
platform answers once and removes their consent, and later texts to them are
bounced. START, JOIN or UNSTOP, or YES after a STOP, gives consent again, in the
words they sent. HELP and INFO are answered with who is texting and how to reach
them: the app's `help{contact}`, on any row, when it keeps one. The app writes
nothing for any of these, and its own code never sees them first.
