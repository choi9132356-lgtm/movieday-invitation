export const accountSides = [
  { key: 'groom', label: '신랑 측' },
  { key: 'bride', label: '신부 측' },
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
