import prisma from '../../config/db'
import { env } from '../../config/env'
import { transporter } from '../../config/mailer'
import { qrTable, venueMapLink } from '../tickets/ticket-mail'
import { getVenueCategories, invitationAreaOf } from '../venues/venues.service'

// .test addresses are reserved for test data (RFC 2606): never send them real email
const send = (mail: Parameters<typeof transporter.sendMail>[0]) =>
  /\.test$/i.test(String(mail.to ?? '')) ? Promise.resolve() : transporter.sendMail(mail)

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const when = (d: Date) =>
  d.toLocaleString('en-GB', { timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const timeOnly = (d: Date) => d.toLocaleString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' })

// Hafletna's Electric Blue identity (CLAUDE.md)
const BLUE = '#4c7dff'
const DEEP = '#2f5bd8'
const MIDNIGHT = '#17123a'
const MIST = '#eef3ff'

export const GROUP_LABEL = { FAMILY: 'Family', FRIENDS: 'Friends' } as const

/**
 * Emails a guest their invitation with its QR code. The code is drawn inside the message (see qrTable
 * in ticket-mail.ts), so it shows in every mail client without downloading anything.
 * Throws when the mail server refuses it, so the caller can show the failure in the console.
 */
export const sendInvitationEmail = async (invitationId: string) => {
  const inv = await prisma.invitation.findUniqueOrThrow({
    where: { id: invitationId },
    select: {
      guestName: true, guestEmail: true, group: true, qrToken: true,
      event: { select: { name: true, startAt: true, doorsOpenAt: true, venue: { select: { slug: true, name: true, address: true, city: true, mapUrl: true, latitude: true, longitude: true } } } },
    },
  })
  const { event } = inv
  const v = event.venue
  const group = GROUP_LABEL[inv.group]
  const map = esc(venueMapLink(v))
  // where invited guests stand, when the venue has an area for them (e.g. Family & Friends)
  const area = await getVenueCategories(v.slug).then(invitationAreaOf).catch(() => null)
  const row = (label: string, value: string) => `
    <tr><td style="padding:7px 0;color:#6b7393;font-size:12px;text-transform:uppercase;letter-spacing:1px" width="36%">${label}</td>
        <td style="padding:7px 0;color:${MIDNIGHT};font-size:15px;font-weight:bold">${value}</td></tr>`

  await send({
    from: `"Hafletna" <${env.MAIL_USER}>`,
    to: inv.guestEmail,
    subject: `You're invited to ${event.name}`,
    text: `Dear ${inv.guestName},

You're invited to ${event.name} as one of our ${group.toLowerCase()} guests.

${when(event.startAt)} (doors open ${timeOnly(event.doorsOpenAt)})
${v.name}, ${v.address}, ${v.city}
Directions: ${venueMapLink(v)}${area ? `\nYour area: ${area.label}` : ''}

Open this email at the gate to show your personal QR code. It admits one person: ${inv.guestName}.`,
    html: `<!doctype html><html><head><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"></head>
<body style="margin:0;padding:0;background:${MIST}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${MIST}" style="background:${MIST};padding:24px 12px">
 <tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:460px;font-family:Arial,Helvetica,sans-serif">
   <tr><td bgcolor="${BLUE}" style="background:${BLUE};background-image:linear-gradient(135deg,${BLUE},${DEEP});border-radius:18px 18px 0 0;padding:24px 26px">
     <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
       <td style="color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:-0.5px">hafletna</td>
       <td align="right"><span style="display:inline-block;background:#ffffff;color:${DEEP};font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;padding:6px 12px;border-radius:999px">${group}</span></td>
     </tr></table>
     <div style="color:#dce6ff;font-size:13px;margin-top:18px;text-transform:uppercase;letter-spacing:2px">You're invited</div>
     <div style="color:#ffffff;font-size:26px;font-weight:bold;margin-top:6px;line-height:1.2">${esc(event.name)}</div>
   </td></tr>
   <tr><td bgcolor="#ffffff" style="background:#ffffff;padding:22px 26px 6px">
     <div style="color:${MIDNIGHT};font-size:16px;line-height:1.5">Dear <b>${esc(inv.guestName)}</b>, we'd love to have you with us as one of our ${group.toLowerCase()} guests.</div>
     <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px">
      ${row('Date', esc(when(event.startAt)))}
      ${row('Doors open', esc(timeOnly(event.doorsOpenAt)))}
      ${row('Venue', `<a href="${map}" target="_blank" style="color:${MIDNIGHT};text-decoration:none">${esc(v.name)}</a><br><span style="font-weight:normal;color:#6b7393;font-size:13px">${esc(v.address)}, ${esc(v.city)}</span>`)}
      ${row('Guest', esc(inv.guestName))}
      ${area ? row('Your area', esc(area.label)) : ''}
     </table>
     <table role="presentation" cellpadding="0" cellspacing="0" style="margin:10px 0 4px"><tr>
       <td bgcolor="${MIST}" style="background:${MIST};border:1px solid #d2dcf5;border-radius:10px">
         <a href="${map}" target="_blank" style="display:inline-block;padding:10px 16px;color:${DEEP};font-size:14px;font-weight:bold;text-decoration:none">📍 Open in Google Maps</a>
       </td>
     </tr></table>
   </td></tr>
   <tr><td bgcolor="#ffffff" style="background:#ffffff;padding:10px 26px"><div style="border-top:2px dashed #e1e9fd;height:1px;line-height:1px">&nbsp;</div></td></tr>
   <tr><td bgcolor="#ffffff" align="center" style="background:#ffffff;padding:12px 26px 8px">
     ${qrTable(inv.qrToken)}
     <div style="color:${MIDNIGHT};font-size:15px;font-weight:bold;margin-top:12px">Show this code at the gate</div>
     <div style="color:#6b7393;font-size:12px;margin-top:4px">${group} invitation · admits one person</div>
   </td></tr>
   <tr><td bgcolor="#ffffff" style="background:#ffffff;border-radius:0 0 18px 18px;padding:12px 26px 24px">
     <div style="background:${MIST};color:${DEEP};font-size:12px;line-height:1.5;padding:11px 13px;border-radius:10px">This invitation is personal to you and can be used once. Please don't share the code.</div>
   </td></tr>
   <tr><td align="center" style="padding:16px;color:#6b7393;font-size:11px">Hafletna · Cairo, Egypt</td></tr>
  </table>
 </td></tr>
</table></body></html>`,
  })
}
