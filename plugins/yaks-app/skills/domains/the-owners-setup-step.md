## The owners' setup step

A domain that is not serving yet is also a step for the space's owners in
**Finish setting up**, the card on their space's pages, and a row on their
Domains page. Both say where it stands in one plain line and link to their
conversation with you. While records are left to add, the row says how many and
where. A domain connected with `domain_connect` says the one thing left to do:
turn DNSSEC off, wait out the day after it, go over the records found with you,
or set the two nameservers, and where. The nameservers show only once the rest
is done. The step checks itself off once the domain is live, so a person who
connects a domain for someone else can leave the change to them. A domain and
its `www` are one step, or two when they open different places. A bare domain's
step stays open until it is live. Where the person keeps their own DNS, the step
asks the Operator which records to add there. No record appears in the step. The
records to add are on Domains, under **Records to add** on the domain's row: a
name below a domain has them, and so does a bare domain sent to its `www`. A
domain bought on yaks.app has no step, since its records are written for the
buyer, and neither does a name under one, whose DNS yaks.app holds.

On Domains, **Use a domain you own** has a field for a domain's name and, once a
Porkbun account is connected, a list of the domains in it. What the person types
or picks arrives in your conversation as a request to set up the domain. For a
customer domain at Porkbun, answer with `domain_connect`
([A domain at Porkbun](a-domain-at-porkbun.md#a-domain-at-porkbun)). For any
other, answer with `domain_connect` too, or with `domain_attach` if they keep
their own DNS.
