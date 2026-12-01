import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { zipEntries } from './zip.js'

const extensions = new Map([
  ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'],
  ['image/gif', 'gif'], ['image/avif', 'avif'], ['video/mp4', 'mp4'],
])

function escapeHtml(value = '') {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return String(value).replace(/[&<>"']/g, character => entities[character])
}

function keepsakeHtml(draft, photos, video, poster) {
  const names = escapeHtml(draft.groom + ' & ' + draft.bride)
  const event = escapeHtml([draft.date, draft.time].filter(Boolean).join(' · '))
  const venue = escapeHtml([draft.venue, draft.hall].filter(Boolean).join(' · '))
  const cover = photos[0] ? '<img class="cover" src="' + photos[0] + '" alt="대표 웨딩 사진">' : ''
  const film = video ? '<section><h2>초대 영상</h2><video controls playsinline preload="metadata" src="' +
    video + '"' + (poster ? ' poster="' + poster + '"' : '') + '></video></section>' : ''
  const gallery = photos.map((photo, index) => '<a href="' + photo + '"><img src="' +
    photo + '" alt="웨딩 사진 ' + (index + 1) + '" loading="lazy"></a>').join('')
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${names}의 결혼식 | 무비데이</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f7f2e8;color:#392f25;font:1rem/1.7 system-ui,sans-serif;text-align:center}
main{max-width:52rem;margin:auto;padding:1rem}header,section{padding:2rem 1rem}header{background:#fffaf1}
h1,h2{font-family:Batang,Georgia,serif;font-weight:normal;line-height:1.35}h1{font-size:clamp(2rem,6vw,3.75rem)}
img,video{display:block;max-width:100%;margin:auto}video{width:100%;max-width:42rem;background:#201a15}
.cover{max-height:70vh;object-fit:contain}.greeting{white-space:pre-wrap;overflow-wrap:anywhere}
.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr));gap:.7rem}
.gallery img{width:100%;aspect-ratio:4/5;object-fit:cover}address{font-style:normal}
</style>
</head>
<body><main>
<header><p>THE WEDDING OF</p><h1>${names}</h1><p>${event}</p>${cover}</header>
${draft.greeting ? '<section><h2>초대합니다</h2><p class="greeting">' + escapeHtml(draft.greeting) + '</p></section>' : ''}
${film}
<section><h2>예식 안내</h2><p>${event}</p><address>${venue}<br>${escapeHtml(draft.address)}</address></section>
${gallery ? '<section><h2>우리의 순간</h2><div class="gallery">' + gallery + '</div></section>' : ''}
</main></body></html>`
}

export async function downloadKeepsake({ databasePath, id, res, json }) {
  const db = new DatabaseSync(databasePath, { readOnly: true })
  try {
    // Hold a read snapshot while streaming so edits and deletions cannot change the exported files.
    db.exec('BEGIN')
    const published = db.prepare('SELECT published FROM invitations WHERE id = ?').get(id)?.published
    if (!published) return json(res, 404, { error: '공개된 청첩장을 찾을 수 없습니다.' })
    const draft = JSON.parse(published)
    const info = db.prepare('SELECT type, length(contents) AS size FROM media WHERE owner = ? AND id = ?')
    const read = db.prepare('SELECT substr(contents, ?, ?) AS bytes FROM media WHERE owner = ? AND id = ?')
    const files = []
    function include(media, basename) {
      if (!media) return null
      const item = info.get(id, media.id)
      const extension = extensions.get(item?.type)
      if (!extension) return null
      const name = 'media/' + basename + '.' + extension
      files.push({ name, size: item.size, *chunks() {
        for (let offset = 0; offset < item.size; offset += 1024 * 1024) {
          yield read.get(offset + 1, Math.min(1024 * 1024, item.size - offset), id, media.id).bytes
        }
      } })
      return name
    }
    const photos = draft.photos.map((photo, index) => include(photo, 'photo-' + String(index + 1).padStart(2, '0')))
    const video = include(draft.video, 'invitation')
    const poster = video ? include(draft.videoPoster, 'video-poster') : null
    if (photos.some(photo => !photo) || (draft.video && !video) || (video && draft.videoPoster && !poster)) {
      return json(res, 409, { error: '첨부 파일을 찾을 수 없습니다. 공개된 청첩장의 사진과 영상을 확인해 주세요.' })
    }
    const html = Buffer.from(keepsakeHtml(draft, photos, video, poster || photos[0]))
    const total = files.reduce((sum, file) => sum + file.size, html.length)
    if (total + (files.length + 1) * 256 >= 0xffffffff) {
      return json(res, 413, { error: '첨부 파일이 ZIP으로 묶기에는 너무 큽니다.' })
    }
    const filename = [draft.groom, draft.bride, '청첩장'].join('-').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    const encoded = encodeURIComponent(filename.toWellFormed() + '.zip').replace(/['()*]/g, character =>
      '%' + character.charCodeAt(0).toString(16).toUpperCase())
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': "attachment; filename=movieday-invitation.zip; filename*=UTF-8''" + encoded,
      'Cache-Control': 'no-store',
    })
    const entries = [{ name: 'index.html', *chunks() { yield html } }, ...files]
    await pipeline(Readable.from(zipEntries(entries)), res)
  } finally {
    db.close()
  }
}
