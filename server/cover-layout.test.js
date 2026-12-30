import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const app = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
const style = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
const refresh = readFileSync(new URL('../src/invitation-refresh.css', import.meta.url), 'utf8')

test('portrait tap-to-start covers keep the original full-bleed crop', () => {
  assert.match(app, /class="theater-start"/)
  assert.match(app, /theater-start-landscape/)
  assert.match(style, /\.theater-start-frame > img\{[^}]*object-fit:cover/)
  assert.match(style, /\.theater-start button\{[^}]*top:50%/)
})

test('landscape tap-to-start covers show the full image instead of cropping the sides', () => {
  assert.match(app, /theater-start-bg/)
  assert.match(style, /\.theater-start-landscape \.theater-start-frame > img\{[^}]*object-fit:contain/)
  assert.match(style, /\.theater-start-bg img\{[^}]*filter:blur\(/)
})

test('only landscape invitation covers switch the main photo to an uncropped layout', () => {
  assert.match(app, /cover-landscape/)
  assert.match(app, /noteCoverShape/)
  assert.match(app, /naturalWidth > image.naturalHeight/)
  assert.match(refresh, /\.page \.storybook-cover \{[^}]*aspect-ratio: 4 \/ 5; object-fit: cover/)
  assert.match(refresh, /\.page \.cover-landscape \.storybook-cover \{[^}]*object-fit: contain/)
  assert.match(style, /\.storybook-cover \{ aspect-ratio: 4 \/ 5; height: auto; object-fit: cover; \}/)
  assert.match(style, /\.cover-landscape \.storybook-cover \{[^}]*object-fit: contain/)
})

test('the invitation video poster keeps 16:9 artwork fully visible', () => {
  assert.match(style, /\.video-poster \{[^}]*object-fit: contain/)
  assert.match(refresh, /\.video-poster \{ object-fit: contain;/)
  assert.match(style, /\.video-frame video \{[^}]*object-fit: contain/)
})
