import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { invitationRoutes } from './server/invitations.js'
import { sampleStorybookHtml } from './server/storybook-overlay.js'

export default defineConfig({
  plugins: [vue(), {
    name: 'sample-storybook-opening',
    apply: 'serve',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const url = new URL(ctx?.originalUrl || '/', 'http://localhost')
        const path = url.pathname.replace(/\/+$/, '') || '/'
        const theater = path === '/sample/theater' || (path === '/sample' && url.searchParams.get('theme') === 'theater')
        return path === '/sample' && !theater ? sampleStorybookHtml(html) : html
      },
    },
  }, {
    name: 'invitation-api',
    configureServer(server) {
      const route = invitationRoutes({
        directory: process.env.DATA_DIR || '.invitation-data',
        password: process.env.ADMIN_PASSWORD,
      })
      server.middlewares.use((req, res, next) => route(req, res, next).catch(next))
    },
  }],
})
