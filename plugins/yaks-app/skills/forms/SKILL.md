---
name: forms
description: "Forms and Sign-ups (yaks.app). Forms and sign-up sheets as rows: a `form` with its `question` rows, the public door at ./api/form/<name> that shows one and takes its answers whatever the app's access, and what a sign-up sets off without any code: a `registration` only the app's owners and editors read, a letter to the person who signed up, and a letter with their answers to each person the form notifies. Opening and closing dates, a capacity, drawing a form on a page, and a plain HTML form that posts to the door."
---

# Forms and Sign-ups

The map is at <https://yaks.app/docs.md>. This page covers forms in full: the
rows that make one, the door a visitor fills it in through, and what a sign-up
sets off.

Use a form whenever somebody who is not a member sends the app something and
people have to hear about it: a sign-up sheet, a request to reserve a hall, a
visitor card, a question for the office. Two things make a form more than rows a
page writes:

- **Its sign-ups send email.** A visitor's own write can never send a letter
  (<https://yaks.app/docs/mail.md>, "Who may send email"). A sign-up through a
  form's door does: the platform writes the letters as the app.
- **Its sign-ups stay with the people who run the app.** A `registration` is
  read only by the app's owners and editors, whatever the app's `access`, so a
  public sign-up sheet never shows one visitor another's phone number.

Each time someone sends a form is an entry of its own. To let people you invited
come back to their own answers without an account, as an RSVP does, give each a
link of their own (<https://yaks.app/docs/guests.md>).

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [A form is rows](a-form-is-rows.md)
- [The door: ./api/form/<name>](the-door-apiformname.md)
- [What a sign-up sets off](what-a-sign-up-sets-off.md)
- [A sign-up taken for a bot's](a-sign-up-taken-for-a-bots.md)
- [A sign-up that holds a date](a-sign-up-that-holds-a-date.md)
