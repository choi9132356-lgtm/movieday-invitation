import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

test('the production image copies every src module the server imports', () => {
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8')
  const copied = new Set()
  for (const match of dockerfile.matchAll(/COPY\s+((?:src\/\S+\s*)+)\.\/src\//g)) {
    for (const token of match[1].trim().split(/\s+/)) copied.add(token.replace(/^src\//, ''))
  }
  const imported = new Set()
  for (const file of readdirSync(new URL('.', import.meta.url))) {
    if (!file.endsWith('.js')) continue
    const source = readFileSync(new URL(file, import.meta.url), 'utf8')
    for (const match of source.matchAll(/from '\.\.\/src\/([^']+)'/g)) imported.add(match[1])
  }
  assert.ok(imported.has('contacts.js'))
  for (const file of imported) {
    assert.ok(copied.has(file), file + ' is imported by the server but not copied into the production image')
  }
})
