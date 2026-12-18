import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(directory, 'storybook/overlay.css'), 'utf8')
const stage = readFileSync(resolve(directory, 'storybook/overlay-stage.html'), 'utf8').trim()
const script = readFileSync(resolve(directory, 'storybook/overlay.js'), 'utf8')

// The closed-book opening is injected into the sample document only.
// Customer pages, the order page, and admin keep the built index.html unchanged.
export function sampleStorybookHtml(template) {
  const withCss = template.replace('</head>', () => '<style id="sb-storybook-css">\n' + css + '\n</style>\n  </head>')
  const withStage = withCss.replace('<div id="app"></div>', () => stage + '\n    <div id="app"></div>')
  // The built page moves the module into <head>. Keep this script at the end of
  // <body> so the book and #app exist before it runs, and before the module.
  const html = withStage.replace('</body>', () => '<script>\n' + script + '\n</script>\n  </body>')
  if (html === template || !html.includes('id="sbStorybook"') || !html.includes('id="sb-storybook-css"')) {
    throw new Error('sample storybook overlay could not be injected')
  }
  return html
}
