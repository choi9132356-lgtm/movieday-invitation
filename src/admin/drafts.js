const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('movieday-admin', 1)
  request.onupgradeneeded = () => request.result.createObjectStore('drafts', { keyPath: 'id' })
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

export async function readDrafts() {
  const db = await database
  return new Promise((resolve, reject) => {
    const request = db.transaction('drafts').objectStore('drafts').getAll()
    request.onsuccess = () => resolve(request.result.sort((a, b) => b.updatedAt - a.updatedAt))
    request.onerror = () => reject(request.error)
  })
}

export function saveDraft(draft) {
  return updateDrafts(store => store.put(draft))
}

export function deleteLocalDraft(id) {
  return updateDrafts(store => store.delete(id))
}

async function updateDrafts(update) {
  const db = await database
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('drafts', 'readwrite')
    update(transaction.objectStore('drafts'))
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
  })
}
