import { inPage } from '@yaks/ui/in-page'
import { totalOf } from './giving.ts'
import { mountPayment } from './embedded-payment.ts'

export let mountGiving = (form: HTMLFormElement): void => {
  let rates = JSON.parse(form.dataset.giving!)
  let amount = form.querySelector<HTMLInputElement>('[name=amount]')!
  let cover = form.querySelector<HTMLInputElement>('[name=cover]')!
  let monthly = form.querySelector<HTMLInputElement>('[value=month]')!
  let total = form.querySelector<HTMLOutputElement>('[data-gift-total]')!
  let amounts = form.querySelector<HTMLElement>('[data-amounts]')!
  let price = () => {
    total.value = totalOf({
      amount: amount.value,
      monthly: monthly.checked,
      cover: cover.checked,
    }, rates)
  }
  for (let button of amounts.querySelectorAll<HTMLButtonElement>('button')) {
    button.addEventListener('click', () => {
      amount.value = button.dataset.amount!
      price()
    })
  }
  amounts.hidden = false
  form.addEventListener('input', price)
  price()
}

if (inPage()) {
  let form = document.querySelector<HTMLFormElement>('form[data-giving]')
  if (form) mountGiving(form)
  let payment = document.querySelector<HTMLFormElement>('form[data-payment]')
  if (payment) {
    void mountPayment(
      payment,
      JSON.parse(payment.dataset.payment!),
      () => location.assign(payment.dataset.paymentDone!),
    )
  }
}
