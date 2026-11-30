export const accountSides = [
  { key: 'groom', label: '신랑 측' },
  { key: 'groomFather', label: '신랑 아버님' },
  { key: 'groomMother', label: '신랑 어머님' },
  { key: 'bride', label: '신부 측' },
  { key: 'brideFather', label: '신부 아버님' },
  { key: 'brideMother', label: '신부 어머님' },
]

export const accountFields = { bank: 40, holder: 40, number: 60 }

export function emptyAccounts() {
  return Object.fromEntries(accountSides.map(({ key }) => [key, { bank: '', holder: '', number: '' }]))
}

export function accountList(accounts) {
  return accountSides.flatMap(({ key, label }) => {
    const account = accounts?.[key]
    return account?.number ? [{ ...account, side: label }] : []
  })
}
