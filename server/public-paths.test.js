import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { resolvePublicPath } from './public-paths.js'

test('the site root opens product selection and invitation deep links stay on the order page', () => {
  assert.equal(resolvePublicPath('/').type, 'app')
  assert.equal(resolvePublicPath('').type, 'app')
  assert.equal(resolvePublicPath('/sample').type, 'app')
  assert.equal(resolvePublicPath('/sample/').type, 'app')
  assert.equal(resolvePublicPath('/order').type, 'app')
  assert.equal(resolvePublicPath('/order/lookup').type, 'app')
  assert.equal(resolvePublicPath('/order/photo').type, 'app')
  assert.equal(resolvePublicPath('/order/s/' + 'a'.repeat(32)).type, 'app')
  assert.equal(resolvePublicPath('/order/photo/s/' + 'a'.repeat(32)).type, 'app')
  assert.equal(resolvePublicPath('/admin').type, 'app')
  assert.equal(resolvePublicPath('/admin/orders').type, 'app')
  assert.equal(resolvePublicPath('/w/123e4567-e89b-12d3-a456-426614174000').type, 'invitation')
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const splash = html.match(/<script>([^<]+)<\/script>/)[1]
  const classes = pathname => {
    const added = []
    const location = { pathname }
    const document = { documentElement: { classList: {
      add(name) { added.push(name) },
      contains(name) { return added.includes(name) },
    } } }
    new Function('location', 'document', splash)(location, document)
    return added
  }
  assert.deepEqual(classes('/'), [])
  assert.deepEqual(classes('/order'), [])
  assert.deepEqual(classes('/admin'), [])
  assert.deepEqual(classes('/w/123e4567-e89b-12d3-a456-426614174000'), ['mv-splash'])
  const lockedWedding = pathname => {
    const added = ['sb-locked']
    const location = { pathname }
    const document = { documentElement: { classList: {
      add(name) { added.push(name) },
      contains(name) { return added.includes(name) },
    } } }
    new Function('location', 'document', splash)(location, document)
    return added
  }
  assert.deepEqual(lockedWedding('/w/123e4567-e89b-12d3-a456-426614174000'), ['sb-locked'])
  assert.deepEqual(classes('/sample'), ['sb-locked'])
  assert.deepEqual(classes('/sample/'), ['sb-locked'])
})
