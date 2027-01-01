---
doc:
  title: Phone Numbers
guide:
  slug: numbers
  asks:
    - say: 'Let me choose and buy a local number the club can use for messages.'
      needs: ['tool:number_find', 'tool:number_buy']
  brief: a space's own phone numbers, bought, assigned to the space or an app, approved for texting, and released
  description: >-
    Phone numbers a space buys and holds (number_find, number_buy,
    number_assign, number_status, number_verify, number_release), what a
    number costs up front, each month, by the minute and by the text, what
    carriers let a number text (people who know it, or many people once its
    10DLC campaign or toll-free verification stands), a number on the space
    as the Operator's line, a number on an app that texts its customers, a
    number connected from the person's own voip.ms account, and releasing a
    number.
---

# Phone Numbers

A space can buy phone numbers of its own and put each on the space, where its
Operator texts and answers from it, or on one of its apps, which texts its
customers from it ([Texts](https://yaks.app/docs/texts.md)).

Back to the map: <https://yaks.app/docs.md>

## Getting a number

Every number tool takes `space`; only an owner of the space may buy, assign,
verify or release one.

    number_find(space, area: '269')          local numbers in an area code
    number_find(space, state: 'MI', city: 'Kalamazoo')
    number_find(space, contains: '4242')     digits the number should contain
    number_find(space, toll_free: true)      toll-free numbers
    number_buy(space, number: '+12695550100')
    number_assign(space, number, app)        the app texts from it
    number_assign(space, number)             the space's Operator texts from it
    number_assign(space, number, calls: 'operator')
                                             the space's Operator answers it
    number_status(space)                     where its texts and calls go, its
                                             price, what it is approved for

`number_find` lists up to five numbers (`limit`, at most 20), each with where it
is local to, both of its prices, and whether it takes texts and calls. A local
search that names no area, state or city looks near the person asking (their
home, else their work, else where they are now) and says why there, widening to
the state when the city has nothing on offer. Local numbers come from voip.ms
and toll-free ones from Telnyx.

`number_buy` buys a number `number_find` offered. A number that is no longer on
offer is refused with others in its area code to choose from. Tell the person
both prices before buying. While the phone company is still confirming an order,
the number reads as pending, and calling `number_buy` again for it says whether
it has gone through.

A number texts nothing until `number_assign` puts it somewhere. On an app, the
app's texts go from it and texts to it arrive in the app's store. On the space,
the Operator texts from it and texts to it reach the Operator. A number texts
for one place at a time: assigning it moves it off wherever it was.

Call `number_status(space)` without `number` to list what the space holds. To
check one number, pass its E.164 number from that list, not one on offer from
`number_find`. With a held `number` and `login: true`, an owner gets the sign-in
a softphone uses to make and take calls on a local number or to call US numbers
from a toll-free number. Outgoing calls show the held number as caller ID. Call
minutes are charged to the space’s budget. Outgoing calls are disabled when the
number is in the trash or the hourly budget check finds no budget left.
Toll-free softphone calls also share a carrier spending limit.

## Where calls go

A local number's calls ring its softphone. A toll-free number's softphone only
makes calls: yaks.app answers the calls to it, and `calls` says how, apart from
where it texts. `'operator'` is the space's Operator, which answers as it does a
text, with the minutes charged to the space. It picks up in its own words, from
what it knows of the caller and its role on that number. `'greeting'` is one
short greeting, with the name of the space's public front page when it has one,
and the call ends. Nothing rings.

    number_assign(space, number, calls: 'operator')
    number_assign(space, number, calls: 'greeting')

With `number` and `calls` alone, the texts stay where they are, so a number can
text for an app while the space's Operator answers it. Answering its calls
doesn't make the Operator text from it or read its texts. As on any app number,
a text from someone the app doesn't know yet, or one asking to join something by
name ("JOIN prayer list"), also goes to the space's Operator, which answers it
from this number, wherever calls go.

Until `calls` is set, the Operator answers a number on the space, and a number
on an app, or not yet assigned, hears the greeting. Moving a number's texts off
the space leaves its calls with the Operator. A number in the shared pool always
hears the greeting. A new number starts answering within the hour after it is
bought.

A person can also connect a number they already have, from their own voip.ms
account, on the connections page, and their Operator texts from it. yaks.app
never cancels a number connected that way and charges nothing for its texts: the
person's own account pays the provider.

## What a number costs

Everything a number costs is spent from the space's one monthly budget, the same
budget models and voice spend from
([AI Models](https://yaks.app/docs/models.md)).

- **Up front**: the provider's charge for the number, rounded up to the cent.
- **Each month**: the provider's monthly charge plus $1. A voip.ms number with a
  $1.10 monthly charge costs $2.10 per month. The price is fixed when the number
  is bought, and charged on the day of the month it was bought (the 28th for a
  number bought on the 29th, 30th or 31st), for as long as the space holds it,
  including while it is in the trash.
- **Softphone calls**: by the minute, at what the provider charged plus 25%,
  counted each hour. Operator calls are metered as they run.
- **Texts**: $0.01 per segment, sent or received. A segment is 160 characters,
  or 70 when the text uses characters outside the basic GSM set (an emoji, for
  one); a longer text is sent as parts of 153 or 67 characters each. A group
  text is charged once for each number it reaches.

`number_buy` takes the up-front price and the first month from the budget at
once, and is refused when the budget cannot cover them. A text that would go
past the budget is not sent and is marked `bounced`. A text that arrives is
always kept and counted, never refused. A number whose space has spent its
budget still takes calls and makes none until the budget has room again.

## What a number is approved to text

US carriers decide what a number may text, and block the rest:

- **Calls**, when the provider says the number takes them.
- **Texts to people who know it**: people who agreed to texts from it, and
  answers to people who texted it first. Every number that takes texts may send
  these.
- **Texts to many people**, once the carriers approve it. For a toll-free number
  that is its toll-free verification, which `number_verify` files with the
  organization's legal name, address, kind and EIN, a contact, what the texts
  are for, a sample text, the monthly volume, and how people agree to be texted
  with a picture of it. Ask the person for each; never invent them. Carriers
  review it over days. For a local number it is a 10DLC campaign registered for
  the organization; once it is approved, record its id with
  `number_assign(space, number, campaign)`.

`number_status` says what each number is approved for. Use a number for those
uses alone.

On the space, a text to its number from someone who does not write in the space
(a viewer, or a stranger such as a resident with a question) is answered by the
space's guest helper, the Operator talking with them in their own conversation
with only their permissions: it reads what anyone may read of the space's apps,
searches and reads the web, and answers by text from the number. It changes
nothing. What needs one of the space's people it raises in their Updates, and it
tells the sender it passed it on. A number approved only for texts to people who
know it is a personal line, and is answered this way. Once its campaign or
verification stands it is the space's public line, and where the space holds a
form, a stranger's text signs them up for it with the Operator instead. A caller
who does not write in the space is answered by the same guest helper, aloud. By
text or by call, it knows which of the apps they can read have a form, offers
the form to someone who wants to leave a request or sign up, and fills it in
with them, one question at a time. When the carriers did not confirm a caller's
number, the call is a conversation of its own: the helper has nothing said from
that number before, and what the caller fills in belongs to that call alone. A
member who writes in the space texts the Operator as themselves. STOP, START and
HELP are answered in the number's own words, whoever sends them.

A number connected from a person's own voip.ms account knows its senders only by
their number, and any of them may be its owner, so a text there that is no group
text and signs nobody up is told to the space's Operator, which tells the owners
when it matters to them, and nobody answers it.

### A phone two people share, or a number that changes hands

The Operator knows who texts or calls by their number alone, and a mobile number
is on one account at a time. So two people who share a phone are one person to
the Operator by text and by call: whoever picks it up is answered as the person
whose account has the number, and can read what that person may read. Adding the
number to a second account is refused. The other person reaches the Operator as
themselves by signing in to chat with their own email address, or by writing
from it.

Once a person takes a number off their account, whoever texts or calls a space
from it next is somebody new. The Operator is not shown what was texted with the
number before, and an answer or a link to approve something that the earlier
person was waiting for is not texted to it. The answer stays in the earlier
person's conversation, and the approval in their Updates.

## Texting from an app's number

An app texts from the number assigned to it, the way it emails: a text is a row
it writes, and a text to the number is a row in its store. The rows, the consent
each person gives first, replies, STOP and HELP, and who may send and read texts
are on [Texts](https://yaks.app/docs/texts.md). An app without a number of its
own texts from yaks.app's shared numbers on a paid plan, and on the free plan
texts only people who already agreed to yaks.app's own texts.

## Releasing a number

`number_release(space, number)` puts the number in the space's trash. Texts stop
at once and calls stop shortly after, and the space keeps paying its monthly
price. Restore it on the manage page's Trash tab, beside deleted apps, to bring
back where it was assigned and its softphone sign-ins. It goes back to the phone
company 30 days after its release. To return it sooner, call `number_release`
again for the number in the trash: it emails an owner a confirmation link, good
for an hour, and their press on that page returns it. Permanently erasing the
space returns every number it holds. A number returned to the phone company may
never be available to buy again. `number_release` never touches a number
connected from a person's own account; disconnecting that account on the
connections page puts its texts back where they went before.
