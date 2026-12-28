import { createApp } from 'vue'
import App from './App.vue'
import { invitationFromDraft } from './invitations.js'
import './style.css'
import './invitation-refresh.css'

const path = location.pathname.replace(/\/+$/, '') || '/'
const publishedPath = /^\/w\/([a-f0-9-]{36})\/?$/.exec(location.pathname)
const params = new URLSearchParams(location.search)
const returnId = params.get('paymentId')
const returnToken = path === '/order' && params.has('cardReturn') && /^mdi[a-f0-9]{32}$/.test(returnId)
  ? sessionStorage.getItem('md-return-' + returnId) : null
if (returnToken && /^[a-f0-9]{32}$/.test(returnToken)) {
  location.replace('/order/s/' + returnToken + '?paymentId=' + returnId + (params.has('code') ? '&code=cancel' : ''))
} else if (path === '/admin') {
  import('./admin/Admin.vue').then(({ default: Admin }) => createApp(Admin).mount('#app'))
} else if (path === '/admin/orders') {
  import('./admin/Orders.vue').then(({ default: Orders }) => createApp(Orders).mount('#app'))
} else if (path === '/') {
  import('./order/ProductSelect.vue').then(({ default: ProductSelect }) => createApp(ProductSelect).mount('#app'))
} else if (path === '/order') {
  import('./order/OrderPage.vue').then(({ default: OrderPage }) => createApp(OrderPage).mount('#app'))
} else if (path === '/order/photo') {
  import('./order/PhotoVideoOrder.vue').then(({ default: PhotoVideoOrder }) => createApp(PhotoVideoOrder).mount('#app'))
} else if (/^\/order\/photo\/s\/[a-f0-9]{32}$/.test(path)) {
  import('./order/PhotoVideoStatus.vue').then(({ default: PhotoVideoStatus }) => createApp(PhotoVideoStatus).mount('#app'))
} else if (path === '/order/lookup') {
  import('./order/OrderLookup.vue').then(({ default: OrderLookup }) => createApp(OrderLookup).mount('#app'))
} else if (/^\/order\/s\/[a-f0-9]{32}$/.test(path)) {
  import('./order/OrderStatus.vue').then(({ default: OrderStatus }) => createApp(OrderStatus).mount('#app'))
} else if (path === '/terms' || path === '/privacy' || path === '/refund') {
  import('./order/LegalPage.vue').then(({ default: LegalPage }) => createApp(LegalPage, { page: path.slice(1) }).mount('#app'))
} else if (publishedPath) {
  fetch('/api/invitations/' + publishedPath[1]).then(async response => {
    if (!response.ok) throw new Error(response.status === 404 ? '공개된 청첩장을 찾을 수 없습니다.' : '청첩장을 불러오지 못했습니다.')
    const details = invitationFromDraft(await response.json(), file => '/api/media/' + file.id)
    createApp(App, { details, invitationId: publishedPath[1] }).mount('#app')
  }).catch(error => {
    document.querySelector('#app').textContent = error instanceof TypeError ? '청첩장을 불러오지 못했습니다.' : error.message
  })
} else if (path === '/sample') {
  const design = new URLSearchParams(location.search).get('design')
  fetch('/api/sample-invitation').then(async response => {
    if (!response.ok) return undefined
    return { ...invitationFromDraft(await response.json(), file => '/api/media/' + file.id), isSample: true }
  }).catch(() => undefined).then(details => createApp(App, { details, invitationId: 'home', design }).mount('#app'))
} else if (location.protocol === 'file:') {
  createApp(App, { preview: true }).mount('#app')
} else {
  document.querySelector('#app').textContent = '페이지를 찾을 수 없습니다.'
}
