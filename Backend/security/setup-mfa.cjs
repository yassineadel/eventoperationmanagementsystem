// Creates an admin's authenticator secret, pairs their phone, and saves the MFA_SECRETS value for the
// deployed server in .env.mfa.json (ignored by Git). Run on a trusted laptop: npm run mfa:setup
// enroll.cjs is for pairing again with a secret that already exists.
const fs = require('node:fs')
const path = require('node:path')

const FILE = path.join(__dirname, '..', '.env.mfa.json')

const readSecrets = (file) => {
  if (!fs.existsSync(file)) return {}
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch { /* the reason could quote a secret */ }
  throw Error(path.basename(file) + ' is not valid. Fix or delete it, then run this again.')
}

const saveSecret = (file, id, secret) => {
  const all = { ...readSecrets(file), [id]: secret }
  // one line, ready to paste into the server's MFA_SECRETS setting
  fs.writeFileSync(file, JSON.stringify(all), { mode: 0o600 })
  return Object.keys(all).length
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Run this in an interactive terminal.')
  require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true })
  const { generateSecret, generateURI, verify } = require('otplib')
  const qr = require('qrcode')
  const { PrismaClient } = require('@prisma/client')
  const rl = require('node:readline/promises').createInterface({ input: process.stdin, output: process.stdout })
  const prisma = new PrismaClient()
  try {
    const email = (process.argv[2] ?? await rl.question("Admin's website email: ")).trim().toLowerCase()
    const user = await prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, email: true, role: true },
    })
    if (!user) throw Error('No website account uses that email.')
    if (user.role !== 'ADMIN') throw Error('That account is not an admin. Make it an admin first.')
    if (readSecrets(FILE)[user.id]) {
      const again = await rl.question('This admin already has a secret. Replace it? The old one stops working once the server is updated. (yes/no) ')
      if (again.trim().toLowerCase() !== 'yes') return console.log('Nothing changed.')
    }
    const secret = generateSecret()
    console.log(await qr.toString(generateURI({ issuer: 'Hafletna', label: user.email, secret }), { type: 'terminal', small: true }))
    console.log('Scan this with an authenticator app. Keep the screen private.')
    let paired = false
    for (let tries = 0; tries < 3 && !paired; tries++) {
      const token = (await rl.question('Six-digit code from the app: ')).trim()
      paired = /^\d{6}$/.test(token) && (await verify({ secret, token })).valid
      if (!paired) console.log("That code didn't match.")
    }
    process.stdout.write('\x1b[2J\x1b[3J\x1b[H') // clear the QR, it contains the secret
    if (!paired) throw Error('Not paired, nothing was saved. Delete the entry from the app, check the phone clock and try again.')
    const count = saveSecret(FILE, user.id, secret)
    console.log('Paired and saved. ' + count + ' admin(s) in Backend/.env.mfa.json.')
    console.log('When everyone is added, paste the whole file into MFA_SECRETS on the server, then delete the file.')
  } finally {
    rl.close()
    await prisma.$disconnect()
  }
}

if (require.main === module) {
  main().catch((error) => {
    // database errors can quote the connection, so only this script's own messages are shown
    console.error(error.constructor === Error ? error.message : 'Could not reach the database. Check Backend/.env.')
    process.exitCode = 1
  })
}
module.exports = { readSecrets, saveSecret }
