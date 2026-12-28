import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { productionTimeNotice } from '../src/order-shared.js'
import { paymentReceivedLetter, statusLetter } from './orders.js'

const legal = readFileSync(new URL('../src/legal.js', import.meta.url), 'utf8')
const business = readFileSync(new URL('../src/business.js', import.meta.url), 'utf8')

test('order pages can show the studio business info without a mail-order number yet', () => {
  assert.match(business, /name: '무비데이스튜디오'/)
  assert.match(business, /representative: '김신원'/)
  assert.match(business, /registrationNumber: '226-34-01829'/)
  assert.match(business, /address: '서울특별시 은평구 진관3로 77, 916동 702호'/)
  assert.match(business, /010-3076-3648/)
  assert.match(business, /mailOrderNumber: ''/)
  assert.match(legal, /businessParagraphs\(\)/)
  assert.match(legal, /productionTimeNotice/)
  assert.doesNotMatch(legal, /\[상호를 입력해 주세요\]/)
  assert.doesNotMatch(legal, /\[대표자명을 입력해 주세요\]/)
  assert.doesNotMatch(legal, /사업자등록번호: \[해당하면/)
  assert.match(business, /이메일 ' \+ contacts\.email/)
  assert.match(business, /인스타그램 ' \+ contacts\.instagramHandle/)
})

test('the receipt email states the 24 hour production time', () => {
  const letter = statusLetter({
    groom: '김', bride: '이', number: 'A1', statusUrl: 'https://invite.example/order/s/abc',
    bank: { configured: false }, priceLabel: '10,000원',
  })
  assert.ok(letter.text.includes(productionTimeNotice))
})

test('the card payment email confirms the order and starts production', () => {
  const letter = paymentReceivedLetter({
    groom: '김민준', bride: '이서연', number: 'MD261221-ABCD',
    statusUrl: 'https://invite.example/order/s/abc', priceLabel: '10,000원',
  })
  assert.equal(letter.subject, 'MD261221-ABCD 청첩장 주문 접수가 완료되었습니다')
  assert.match(letter.text, /안녕하세요, 무비데이스튜디오입니다/)
  assert.match(letter.text, /김민준 · 이서연 님의 청첩장 주문이 접수되었습니다/)
  assert.match(letter.text, /주문번호 MD261221-ABCD/)
  assert.match(letter.text, /신용카드 결제가 확인되었습니다/)
  assert.match(letter.text, /저택 청첩장 제작을 시작합니다/)
  assert.doesNotMatch(letter.text, /시안/)
  assert.match(letter.text, /https:\/\/invite\.example\/order\/s\/abc/)
  assert.ok(letter.text.includes(productionTimeNotice))
  assert.match(letter.text, /무비데이스튜디오$/)
})
