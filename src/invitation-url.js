const railwayOrigin = 'https://movieday-invitation-production.up.railway.app'
export const publicOrigin = 'https://invite.movieday.co.kr'

export function invitationUrl(path, origin) {
  return new URL(path, origin === railwayOrigin ? publicOrigin : origin)
}
