import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { resolvePublicPath } from './public-paths.js'

test('the site root redirects to the order page and the sample stays at /sample', () => {
  assert.deepEqual(resolvePublicPath('/'), { type: 'redirect', location: '/order' })
  assert.deepEqual(resolvePublicPath(''), { type: 'redirect', location: '/order' })
  assert.equal(resolvePublicPath('/sample').type, 'app')
  assert.equal(resolvePublicPath('/sample/').type, 'app')
  assert.equal(resolvePublicPath('/order').type, 'app')
  assert.equal(resolvePublicPath('/order/lookup').type, 'app')
  assert.equal(resolvePublicPath('/order/s/' + 'a'.repeat(32)).type, 'app')
  assert.equal(resolvePublicPath('/admin').type, 'app')
  assert.equal(resolvePublicPath('/admin/orders').type, 'app')
  assert.equal(resolvePublicPath('/w/123e4567-e89b-12d3-a456-426614174000').type, 'invitation')
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const splash = html.match(/<script>([^<]+)<\/script>/)[1]
  const shows = pathname => {
    let shown = false
    const location = { pathname }
    const document = { documentElement: { classList: { add(name) { if (name === 'mv-splash') shown = true } } } }
    new Function('location', 'document', splash)(location, document)
    return shown
  }
  assert.equal(shows('/'), false)
  assert.equal(shows('/order'), false)
  assert.equal(shows('/w/123e4567-e89b-12d3-a456-426614174000'), true)
  assert.equal(shows('/sample'), true)
})
