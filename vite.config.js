import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { invitationRoutes } from './server/invitations.js'

export default defineConfig({
  plugins: [vue(), {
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
