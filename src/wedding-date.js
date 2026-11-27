const dayMs = 86_400_000
const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function daysUntil(date, now = new Date()) {
  const parts = Object.fromEntries(dateFormat.formatToParts(now).map(({ type, value }) => [type, value]))
  const today = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day))
  return (Date.parse(date + 'T00:00:00Z') - today) / dayMs
}

export function calendarDays(date) {
  const [year, month, day] = date.split('-').map(Number)
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return {
    year, month, day,
    cells: Array.from({ length: firstWeekday + daysInMonth }, (_, index) =>
      index < firstWeekday ? null : index - firstWeekday + 1),
  }
}

export function weddingTime(date, time) {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', dateStyle: 'long', timeStyle: 'short',
  }).format(new Date(date + 'T' + time + ':00+09:00'))
}
