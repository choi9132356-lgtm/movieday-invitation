import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { resolvePublicPath } from './public-paths.js'

test('the site root redirects to the order page and the sample stays at /sample', () => {
  assert.deepEqual(resolvePublicPath('/'), { type: 'redirect', location: '/order' })
  assert.deepEqual(resolvePublicPath(''), { type: 'redirect', location: '/order' })
  assert.equal(resolvePublicPath('/sample').type, 'app')
  assert.equal(resolvePublicPath('/sample/').type, 'app')
  assert.equal(resolvePublicPath('/sample/theater').type, 'app')
  assert.equal(resolvePublicPath('/sample/popup').type, 'app')
  assert.equal(resolvePublicPath('/order').type, 'app')
  assert.equal(resolvePublicPath('/order/lookup').type, 'app')
  assert.equal(resolvePublicPath('/order/s/' + 'a'.repeat(32)).type, 'app')
  assert.equal(resolvePublicPath('/admin').type, 'app')
  assert.equal(resolvePublicPath('/admin/orders').type, 'app')
  assert.equal(resolvePublicPath('/w/123e4567-e89b-12d3-a456-426614174000').type, 'invitation')
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const splash = html.match(/<script>([^<]+)<\/script>/)[1]
  const classes = pathname => {
    const added = []
    const location = { pathname, search: '' }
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
    const location = { pathname, search: '' }
    const document = { documentElement: { classList: {
      add(name) { added.push(name) },
      contains(name) { return added.includes(name) },
    } } }
    new Function('location', 'document', splash)(location, document)
    return added
  }
  assert.deepEqual(lockedWedding('/w/123e4567-e89b-12d3-a456-426614174000'), ['sb-locked'])
  assert.deepEqual(classes('/sample'), [])
  assert.deepEqual(classes('/sample/'), [])
})

test('sample pages mount theme tabs and guest invitations do not', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1])
  const tabs = scripts.find(script => script.includes('sample-theme-tabs'))
  assert.ok(tabs)
  function mount(pathname, search) {
    const appended = []
    const classes = []
    const document = {
      documentElement: { classList: { add(name) { classes.push(name) } } },
      body: { appendChild(node) { appended.push(node) } },
      createElement() {
        return { className: '', innerHTML: '', addEventListener() {} }
      },
      querySelectorAll() { return [] },
    }
    new Function('location', 'document', 'URLSearchParams', tabs)({ pathname, search }, document, URLSearchParams)
    return { appended, classes }
  }
  const storybook = mount('/sample', '')
  assert.equal(storybook.appended.length, 1)
  assert.match(storybook.appended[0].innerHTML, /저택/)
  assert.match(storybook.appended[0].innerHTML, /href="\/sample\?theme=theater"/)
  assert.match(storybook.appended[0].innerHTML, /href="\/sample\?theme=popup"/)
  assert.match(storybook.appended[0].innerHTML, /aria-current="page">저택/)
  assert.match(storybook.appended[0].innerHTML, />동화책<\/a><a href="\/sample\?theme=theater"[^>]*>극장<\/a><a href="\/sample"[^>]*>저택<\/a>/)
  const theater = mount('/sample', '?theme=theater')
  assert.match(theater.appended[0].innerHTML, /aria-current="page">극장/)
  assert.equal(theater.classes.includes('sample-theme-theater'), true)
  assert.equal(mount('/sample/theater', '').appended.length, 1)
  const popup = mount('/sample', '?theme=popup')
  assert.match(popup.appended[0].innerHTML, /aria-current="page">동화책/)
  assert.equal(popup.classes.includes('sample-theme-theater'), false)
  assert.equal(mount('/sample/popup', '').appended.length, 1)
  assert.equal(mount('/w/123e4567-e89b-12d3-a456-426614174000', '').appended.length, 0)
})
