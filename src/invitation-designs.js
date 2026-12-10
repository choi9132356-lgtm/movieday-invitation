export const defaultInvitationDesign = 'green'

export const invitationDesigns = [
  { id: 'burgundy', name: '클래식 버건디', color: '#582436' },
  { id: 'ivory', name: '클래식 아이보리', color: '#f0e5d1' },
  { id: defaultInvitationDesign, name: '포레스트 그린', color: '#2b3f31' },
]

export function isInvitationDesign(id) {
  return invitationDesigns.some(design => design.id === id)
}

export function invitationDesign(id) {
  return invitationDesigns.find(design => design.id === id) ?? invitationDesigns[2]
}
