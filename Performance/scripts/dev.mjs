// Starts the runner and the dashboard together. Ctrl+C stops both.
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const procs = [
  ['runner', [path.join(root, 'runner', 'server.mjs')], '\x1b[38;2;76;125;255m'],
  ['dashboard', [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')], '\x1b[38;2;143;176;255m'],
].map(([name, args, colour]) => {
  const child = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  const prefix = `${colour}[${name}]\x1b[0m `
  const pipe = (stream, out) =>
    stream.on('data', (chunk) => out.write(chunk.toString().replace(/^(?=.)/gm, prefix)))
  pipe(child.stdout, process.stdout)
  pipe(child.stderr, process.stderr)
  child.on('exit', (code) => {
    console.log(`${prefix}exited (${code})`)
    stop()
  })
  return child
})

let stopping = false
function stop() {
  if (stopping) return
  stopping = true
  for (const child of procs) if (child.exitCode === null) child.kill()
  setTimeout(() => process.exit(0), 500)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
