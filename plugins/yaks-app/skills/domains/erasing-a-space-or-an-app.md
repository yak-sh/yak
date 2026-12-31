## Erasing a space or an app

Permanently erasing a space gives back its hostnames and removes all the DNS
records of each domain it connected by its nameservers, mail included. In a
person's own Porkbun account, only the records yaks.app added are removed. The
confirmation letter and page name each one. A deleted space is erased this way
30 days after it was deleted, with no letter first. Before then, or before the
owner confirms erasing it sooner, have them set up its DNS with another
provider, mail records included, and change the nameservers at their registrar.

A domain bought through yaks.app is not erased. It stays registered, its name
stays held, and it moves to a space the owner owns, serving nothing until they
choose an app for it on that space's **Domains** page, which takes the Plus plan
or the Pro plan. An owner with no other space keeps it too: it moves to the next
space they own, and cannot be renewed before then. To move it to another
registrar, they write to hello@yaks.app. The confirmation letter and page say
where each one goes.

A space in the trash keeps its domains and their DNS. Only a renewal already
paid for goes through while it is there.

Permanently erasing an app leaves every domain that opened it with the space,
serving nothing. `domain_connect` points a connected one at another app,
`domain_attach` a name attached by its records, and the Domains page any of
them. Each can be released.

### Managing DNS records

Space owners can open **DNS records** on a domain’s row in **Domains**, or ask
its Operator to list, add, replace or remove records with `domain_dns`. The row
lists the records under what each does (your website, your email, proving
ownership, everything else) with its type beside it, and each has **Edit** and
**Remove**. **New record** opens one form: pick a type and it asks only what
that type needs, with TTL under **Advanced options**. Pasting what a service
says to add fills the form. Leave the name empty, or use `@`, for the domain
itself. With `domain_dns`, replace a record by giving the current record to
remove as well as its replacement.

For a DNS zone that yaks.app can manage, the Operator returns a preview link.
The preview shows exactly what will be removed and added and warns of possible
website or email disruption. A signed-in owner must confirm the preview before
any DNS record changes. Domains lists applied changes and offers **Review
undo**. Undo is another DNS change and needs a new confirmation. If DNS has
changed since that edit, review the current records and prepare a new change.

For a domain whose DNS is managed elsewhere, Domains says where, links to that
provider when its nameservers name one, and gives the records to copy there,
with no form. The Operator and Domains show public DNS lookups for it, not an
inventory of the zone. DNS record changes do not buy, renew or transfer a domain
or change the nameservers at its registrar.
