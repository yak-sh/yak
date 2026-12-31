## Type conflicts between apps

Declaring a component whose home is another app is refused for two reasons: the
same property with two types, or another `sync` or `durable` lifetime. The rows
already written under the home's declaration define what the component is, and
no manifest may rewrite them.

    vocab.json: book.pages is text in this app and number in reading-list,
      where book lives — a property keeps the type its rows were written under

The whole manifest is checked before anything is created, so a refused deploy
changes nothing at all: not the home's property, not this app's own components,
not its files.

An installed copy of a published app is never refused for this, since the person
installing it can edit neither manifest. A component of the copy's that differs
from the space's stays the copy's own, stored in the copy, and the space's app
keeps its own under the same name. Name the app on a call to reach the one you
mean.
