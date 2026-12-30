import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { defaultOrderTheme, invitationThemes, productionTimeNotice, requestedOrderTheme, statusHint } from '../src/order-shared.js'

const orderPage = readFileSync(new URL('../src/order/OrderPage.vue', import.meta.url), 'utf8')
const orderStatus = readFileSync(new URL('../src/order/OrderStatus.vue', import.meta.url), 'utf8')
const adminOrders = readFileSync(new URL('../src/admin/Orders.vue', import.meta.url), 'utf8')
const legal = readFileSync(new URL('../src/legal.js', import.meta.url), 'utf8')

test('the order page uses a four-step flow without customer draft selection', () => {
  assert.match(orderPage, /내용 입력[\s\S]*내용 확인[\s\S]*결제[\s\S]*완성/)
  assert.doesNotMatch(orderPage, /시안 선택/)
  assert.doesNotMatch(orderPage, /시안 2장/)
  assert.doesNotMatch(orderPage, /시안을 고르실 때까지/)
  assert.match(orderPage, /결제가 확인되면 올려 주신 사진으로 청첩장과 초대 영상이 만들어지고, 24시간 이내에 완성됩니다/)
  assert.match(orderPage, /이름, 예식 일시, 예식장은 영상·자막·내레이션에 입력한 그대로 들어갑니다/)
  assert.match(orderPage, /신청 후 입력 실수는 고칠 수 없고, 저희 실수로 잘못 나온 경우에만 다시 만듭니다/)
})

test('all theme cards describe production without a customer draft step', () => {
  assert.deepEqual(invitationThemes.map(theme => theme.id), ['popup', 'theater', 'storybook'])
  for (const theme of invitationThemes) {
    assert.match(theme.summary, /시안 선택 없이 사진만 올리면 바로 제작돼요/)
    assert.doesNotMatch(theme.summary, /시안 2장/)
  }
})

test('the order page lists 동화책 first and selects it unless a theme is already chosen', () => {
  assert.equal(defaultOrderTheme, 'popup')
  assert.match(orderPage, /동화책·극장·저택 세 가지 테마 중 고르고/)
  assert.doesNotMatch(orderPage, /저택·극장·동화책/)
  assert.doesNotMatch(orderPage, /동화책·저택·극장/)
  assert.match(orderPage, /theme: requestedOrderTheme\(location\.search\)/)
  assert.equal(requestedOrderTheme(''), 'popup')
  assert.equal(requestedOrderTheme('?design=ivory'), 'popup')
  assert.equal(requestedOrderTheme('?theme=storybook'), 'storybook')
  assert.equal(requestedOrderTheme('?theme=theater'), 'theater')
  assert.equal(requestedOrderTheme('?theme=popup'), 'popup')
  assert.equal(requestedOrderTheme('?theme=unknown'), 'popup')
  assert.equal(requestedOrderTheme('?theme=theater', 'storybook'), 'storybook')
  assert.match(adminOrders, /모든 테마[\s\S]*동화책[\s\S]*극장[\s\S]*저택/)
})

test('the order page falls back to 8,900원 and bank transfer during open beta', () => {
  assert.match(orderPage, /8,900원/)
  assert.doesNotMatch(orderPage, /10,000원/)
  assert.match(orderPage, /오픈베타 기간에는 계좌이체로만 결제할 수 있어요/)
  assert.match(orderStatus, /오픈베타 기간에는 계좌이체로만 결제할 수 있어요/)
  assert.match(legal, /오픈베타 기간에는 계좌이체로만 결제할 수 있습니다/)
})

test('customer progress copy starts production after payment for every theme', () => {
  assert.equal(productionTimeNotice, '청첩장은 결제 확인 후 24시간 이내에 완성됩니다.')
  assert.doesNotMatch(productionTimeNotice, /시안/)
  assert.doesNotMatch(statusHint.payment_confirmed, /시안/)
  assert.doesNotMatch(statusHint.producing, /시안/)
  assert.match(orderStatus, /title: '제작 중'/)
  assert.match(orderStatus, /결제 확인 후 바로 제작이 시작됩니다/)
  assert.match(legal, /결제가 확인되면 올려 주신 사진으로 청첩장과 초대 영상이 만들어집니다/)
  assert.doesNotMatch(legal, /시안 2장/)
})
