let escapes = {
  '&': '&amp;',
  '"': '&quot;',
  "'": '&#39;',
  '<': '&lt;',
  '>': '&gt;',
}
export let esc = (s) => String(s ?? '').replace(/[&"'<>]/g, (c) => escapes[c])
let label = (key) => `<span data-copy="events.${key}"></span>`
let chair = (key, from) => `data-copy="events.${key}"${from ?? ''}`
export let link = (row) => 'events/' + row.entity.eid
let currency = (cents) =>
  `<span data-usd="${cents}">${(cents / 100).toFixed(2)} USD</span>`

let time = ({ starts, ends, zone }) =>
  `<time datetime="${esc(starts)}" data-ends="${esc(ends)}" data-zone="${
    esc(zone)
  }">${esc(starts)}</time>`
let venue = (event) =>
  Number.isFinite(event.longitude) && Number.isFinite(event.latitude)
    ? `<div class="place-map Events_Map" data-place="${event.longitude},${event.latitude}">${
      esc(event.place)
    }</div>`
    : `<p>${
      esc(event.place)
    }</p><a class="anchor" href="https://www.openstreetmap.org/search?query=${
      encodeURIComponent(event.place)
    }"
    ${chair('mapSearch')}></a>`

let imagery = (photo, front = false) =>
  photo
    ? `<img class="Events_Photo" src="${esc(photo.src)}" alt="${
      esc(photo.alt)
    }" decoding="async"${front ? '' : ' loading="lazy"'}>`
    : ''
let photoFigure = (photo) =>
  `<figure class="Events_Figure">${imagery(photo)}${
    photo.caption
      ? `<figcaption class="Events_Caption">${esc(photo.caption)}</figcaption>`
      : ''
  }</figure>`

let card = (row, photo) => `
  <article class="Events_Card">
    ${imagery(photo)}
    <div class="Events_CardBody">
      ${
  row.lovedfirst_event
    ? `<p class="Events_Meta">${time(row.lovedfirst_event)}</p>`
    : ''
}
      <h3 class="Events_CardTitle"><a href="${link(row)}">${
  esc(row.fundraiser_page.title)
}</a></h3>
      ${
  row.lovedfirst_event
    ? `<p class="Events_Meta">${esc(row.lovedfirst_event.place)}</p>`
    : ''
}
      <p>${esc((row.fundraiser_page.body ?? '').split(/\n+/)[0])}</p>
    </div>
  </article>`

let group = (title, rows, empty, photos) => `
  <section class="Events_Section" aria-labelledby="${title}">
    <h2 id="${title}" class="Events_Title" ${chair(title)}></h2>
    ${
  rows.length
    ? `<div class="Events_Grid">${
      rows.map((row) => card(row, photos?.get(row.entity.eid))).join('')
    }</div>`
    : `<p ${chair(empty)}></p>`
}
  </section>`

export let listing = ({ upcoming, past, campaigns }, photos) =>
  group('upcoming', upcoming, 'noUpcoming') +
  group('past', past, 'noPast', photos) +
  group('campaigns', campaigns, 'noCampaigns')

let available = (offer) => offer.remaining !== 0
let itemRow = (row, offer, past) => `
  <article class="Events_Offer">
    <div class="Events_OfferText">
      <h3 class="Events_CardTitle">${esc(offer.name)}</h3>
      <p>${offer.price_cents ? currency(offer.price_cents) : label('free')}
        ${offer.names ? label(offer.names === 1 ? 'perPerson' : 'perTeam') : ''}
        ${offer.test ? ` · ${label('testShort')}` : ''}</p>
      ${
  offer.remaining == null || !available(offer)
    ? ''
    : `<p class="Events_Meta">${offer.remaining} ${label('remaining')}</p>`
}
    </div>
    ${
  past
    ? ''
    : available(offer)
    ? `<a class="pill" href="${link(row)}/pay/${offer.id}">${
      label(
        offer.names ? offer.price_cents ? 'getTicket' : 'signUp' : 'chooseItem',
      )
    }</a>`
    : `<p class="Events_Meta">${label('soldOut')}</p>`
}
  </article>`

let campaignStatus = (goal, raised, names, moreNames) => `
  <section class="Events_Section">
    <h2 class="Events_Title" ${chair('progress')}></h2>
    <div class="Events_Progress">
      <p><strong>${currency(raised)}</strong> ${label('raisedOf')} ${
  currency(goal)
}</p>
      <progress class="Events_Track" value="${
  Math.min(raised, goal)
}" max="${goal}" aria-labelledby="campaign-progress"></progress>
      <span id="campaign-progress" class="Events_VisuallyHidden" ${
  chair('progress')
}></span>
    </div>
    ${
  names.length
    ? `<details class="Events_Supporters">
      <summary ${chair('supporters')}></summary><ul>${
      names.map((name) => `<li>${esc(name)}</li>`).join('')
    }</ul>
      ${
      moreNames
        ? `<a class="anchor" href="${esc(moreNames)}" ${
          chair('moreSupporters')
        }></a>`
        : ''
    }
    </details>`
    : ''
}
  </section>`

export let detail = (
  { row, offers, photos, past, raised, names, moreNames },
) => {
  let { lovedfirst_event: event, lovedfirst_campaign: campaign } = row
  return `
    <div class="Events_Story">${esc(row.fundraiser_page.body)}</div>
    ${
    event
      ? `<section class="Events_Section" aria-labelledby="event-where">
      <h2 id="event-where" class="Events_Title" ${chair('where')}></h2>
      ${venue(event)}
    </section>`
      : ''
  }
    ${
    campaign
      ? campaignStatus(campaign.goal_cents, raised, names, moreNames)
      : ''
  }
    ${
    offers.length && !past
      ? `<section class="Events_Section">
      <h2 class="Events_Title" ${chair(event ? 'registration' : 'items')}></h2>
      <div class="Events_Offers">${
        offers.map((offer) => itemRow(row, offer, past)).join('')
      }</div>
    </section>`
      : ''
  }
    ${
    photos.length
      ? `<section class="Events_Section">
      <h2 class="Events_Title" ${chair('photos')}></h2>
      <div class="Events_Grid">${photos.map(photoFigure).join('')}</div>
    </section>`
      : ''
  }`
}

export let eventHero = (row) => {
  let event = row.lovedfirst_event
  if (!event) return ''
  return `<p class="Events_Datetime">${time(event)} · ${esc(event.place)}</p>
    <a class="anchor" href="${link(row)}/calendar.ics" ${
    chair('calendar')
  }></a>`
}

let control = (key, name, props) => `
  <label class="Events_Field">${
  label(key)
}<input class="Events_Input" name="${name}" ${props}></label>`

let namesFields = (count) =>
  Array.from({ length: count }, (_, i) => `
  <label class="Events_Field">
    ${label(count === 1 ? 'attendee' : 'teamMember')}${
    count === 1 ? '' : ' ' + (i + 1)
  }
    <input class="Events_Input" name="attendee" required maxlength="120" autocomplete="${
    i ? 'off' : 'name'
  }"
      data-copy-placeholder="events.attendeeHint">
  </label>`).join('')

let inscriptionFields = (limit, showNames) => `
  <label class="Events_Field">${label('inscription')}
    <textarea class="Events_Input" name="inscription" rows="2" required maxlength="${
  limit * 2
}"
      aria-describedby="inscription-length" data-copy-placeholder="events.inscriptionHint"></textarea>
  </label>
  <p id="inscription-length" class="Events_Meta"><output id="inscription-count">0</output> / ${limit} ${
  label('characters')
}</p>
  ${
  showNames
    ? control(
      'publicName',
      'public_name',
      'maxlength="120" data-copy-placeholder="events.publicNameHint"',
    )
    : ''
}`

export let checkout = (row, offer) => `
  <div id="event-payment" class="Events_Checkout" data-offer="${offer.id}" data-limit="${
  offer.inscription_limit ?? ''
}">
    <div class="Events_Offer">
      <div class="Events_OfferText">
        <h2 class="Events_CardTitle">${esc(offer.name)}</h2>
        <p>${
  offer.price_cents ? currency(offer.price_cents) : label('free')
}</p>
        ${
  offer.price_cents
    ? `<p>${label('giftPortion')} ${currency(offer.gift_cents)}</p>`
    : ''
}
      </div>
    </div>
    ${offer.test ? `<p class="Events_Test" ${chair('testMode')}></p>` : ''}
    <form id="event-selection" class="Events_Form">
      ${
  offer.names ? namesFields(offer.names) : inscriptionFields(
    offer.inscription_limit,
    row.lovedfirst_campaign?.show_names,
  )
}
      <button class="pill Events_Submit" type="submit" ${
  chair(offer.price_cents ? 'continue' : 'confirmSignup')
}></button>
    </form>
    <form id="event-card" class="Events_Form" hidden>
      <div data-wallets hidden></div>
      ${
  control(
    'buyerName',
    'name',
    'required autocomplete="name" data-copy-placeholder="events.buyerNameHint"',
  )
}
      ${
  control(
    'email',
    'email',
    'type="email" required autocomplete="email" data-copy-placeholder="events.emailHint"',
  )
}
      <div data-payment-element></div>
      <p class="Events_Meta" role="status" data-payment-status></p>
      <button class="pill Events_Submit" type="submit" disabled ${
  chair('pay')
}></button>
    </form>
    ${
  receipt(
    offer.price_cents ? 'paymentConfirmed' : 'signupConfirmed',
    available(offer) ? link(row) + '/pay/' + offer.id : '',
  )
}
    <p id="event-status" class="Events_Meta" role="status"></p>
  </div>`

let receipt = (label, again = '') =>
  `<div id="event-receipt" class="Events_Receipt" hidden>
      <h2 class="Events_Title" ${chair(label)}></h2>
      <p id="receipt-event"></p>
      <p id="receipt-fund"></p>
      <p id="receipt-totals"></p>
      ${
    again
      ? `<a class="anchor" id="event-again" href="${again}" ${
        chair('again')
      }></a>`
      : ''
  }
    </div>`

export let receiptOnly = (id) => `
  <div id="event-payment" class="Events_Checkout" data-offer="${id}" data-receipt-only>
    ${receipt('paymentConfirmed')}
    <p id="event-status" class="Events_Meta" role="status" ${
  chair('unavailable')
}></p>
  </div>`
