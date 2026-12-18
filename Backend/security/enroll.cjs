// Render an already provisioned seed on a trusted operator terminal only.
const { generateURI, verify } = require('otplib')
const { z } = require('zod')
const qr = require('qrcode')
const readline = require('node:readline/promises')

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Interactive terminal required')
  const id = z.uuid().parse(process.argv[2])
  const secret = z.string().regex(/^[A-Z2-7]{32}$/).parse(JSON.parse(process.env.MFA_SECRETS || '{}')[id])
  const uri = generateURI({ issuer: 'Hafletna', label: id, secret })
  const code = await qr.toString(uri, { type: 'terminal', small: true })
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    console.log(code)
    const token = (await rl.question('Scan privately, then enter a six-digit code to verify pairing. ')).trim()
    if (!/^\d{6}$/.test(token) || !(await verify({ secret, token })).valid) throw Error()
  } finally {
    rl.close()
    process.stdout.write('\x1b[2J\x1b[3J\x1b[H')
  }
  console.log('Authenticator pairing verified locally. Use the next code to sign in.')
}
main().catch(() => {
  console.error('Pairing failed. Check the private terminal, user ID, provisioned seed and current code.')
  process.exitCode = 1
})
