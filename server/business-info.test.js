import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { productionTimeNotice } from '../src/order-shared.js'
import { statusLetter } from './orders.js'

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
