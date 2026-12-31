## The number a text leaves from

On a paid plan (Plus or Pro), an app texts with no setup: its texts leave from
yaks.app's shared numbers, which every paid space's apps use. A space that wants
a number of its own, one its customers save and recognize, buys one and gives it
to the app:

1. `number_find` lists numbers on offer and their prices.
2. `number_buy` buys the one the person chooses, from the space's budget.
3. `number_assign(number, app)` puts it on the app.

An app with a number of its own always texts from it.

How replies find the app on a shared number: each shared number texts one person
for one app. The first app to text someone from a number keeps that number for
them, and another app texting the same person gets the next one. So a reply the
person sends to that number reaches the app that texted them from it, and no
other app sees it. The same app always texts the same person from the same
number. If every shared number already texts that person for another app, the
text is bounced and the reason says to give the app a number of its own.

The shared numbers cost the space nothing beyond each text it sends
([What a text costs](what-a-text-costs.md#what-a-text-costs)).

Since a shared number texts for many apps, start each text with the app's name
("SnapCircle: your album closes tomorrow"), so the person knows who it is from.

On the free plan, an app without a number of its own texts only people who
agreed to yaks.app's own texts, and every other text is bounced with that
reason. So on the free plan, buy and assign a number before building anything
that depends on texts, or move to the Plus plan.

US carriers block texts to many people from a number that is not approved for
business texting. A local number needs a 10DLC campaign, which `number_assign`
records, and a toll-free number needs a verification, which `number_verify`
files. `number_status(space)` lists what each number the space holds is approved
for. Until then the number texts people who know it, and a text a carrier
refuses is bounced with the carrier's reason. The page can ask `GET ./api/line`
for `{number, campaign}` (either may be null) and warn its owner before a send
to many people. Where the number is on a phone account the owner connected,
`GET ./api/line?sent` answers `{number, sent}` to an owner or editor: every text
that account sent in the last 24 hours as `{id, at}`, texts sent outside the app
included. An `id` is the `text.message_id` of a text the app sent. `sent` is
null for any other number. The provider can take ten seconds to answer, and a
503 means it could not say, so show the rest of the page without waiting.

What a number costs, and what it is approved to text, is on
[Phone Numbers](https://yaks.app/docs/numbers.md).
