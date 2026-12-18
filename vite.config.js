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
        const path = String(ctx?.originalUrl || '').split('?')[0].replace(/\/+$/, '') || '/'
        return path === '/sample' ? sampleStorybookHtml(html) : html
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
