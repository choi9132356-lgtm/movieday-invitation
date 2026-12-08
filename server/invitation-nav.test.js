import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('the invitation header skips the greeting and does not rewrite the hash', () => {
  const source = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  const start = source.indexOf('const navItems')
  const nav = source.slice(start, source.indexOf('].filter', start))
  assert.equal(nav.includes('인사말'), false)
  assert.match(nav, /id: 'film'[\s\S]*id: 'gallery'[\s\S]*id: 'location'[\s\S]*id: 'accounts'[\s\S]*id: 'guestbook'/)
  assert.match(source, /id="greeting"/)
  const navigate = source.slice(source.indexOf('function navigateSection'), source.indexOf('</script>'))
  assert.match(navigate, /preventDefault\(\)/)
  assert.equal(navigate.includes("has('manage')"), false)
})
