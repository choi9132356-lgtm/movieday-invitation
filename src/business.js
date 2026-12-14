import { studioContacts } from './contacts.js'

// mailOrderNumber is the 통신판매업 신고번호. Leave it empty until one is issued.
export const businessProfile = {
  name: '무비데이스튜디오',
  representative: '김신원',
  registrationNumber: '226-34-01829',
  address: '서울특별시 은평구 진관3로 77, 916동 702호',
  phone: '010-3076-3648',
  mailOrderNumber: '',
}

export function businessParts(contacts = studioContacts()) {
  const parts = [
    { text: '상호 ' + businessProfile.name },
    { text: '대표 ' + businessProfile.representative },
    { text: '사업자등록번호 ' + businessProfile.registrationNumber },
  ]
  if (businessProfile.mailOrderNumber) {
    parts.push({ text: '통신판매업 신고번호 ' + businessProfile.mailOrderNumber })
  }
  parts.push(
    { text: '전화번호 ' + businessProfile.phone, href: 'tel:' + businessProfile.phone.replaceAll('-', '') },
    { text: '주소 ' + businessProfile.address },
    { text: '이메일 ' + contacts.email, href: contacts.emailHref },
  )
  return parts
}

export function businessParagraphs(contacts = studioContacts()) {
  const lines = [
    '상호: ' + businessProfile.name,
    '대표: ' + businessProfile.representative,
    '사업자등록번호: ' + businessProfile.registrationNumber,
  ]
  if (businessProfile.mailOrderNumber) lines.push('통신판매업 신고번호: ' + businessProfile.mailOrderNumber)
  lines.push(
    '전화번호: ' + businessProfile.phone,
    '주소: ' + businessProfile.address,
    '연락처: 이메일 ' + contacts.email + ', 인스타그램 ' + contacts.instagramHandle + ', 카카오톡 오픈채팅 ' + contacts.kakaoUrl,
  )
  return lines
}
