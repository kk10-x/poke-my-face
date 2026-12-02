// Runs the relay and the Vite dev server together, without extra dependencies.
import { spawn } from 'node:child_process'

const procs = [
  spawn(process.execPath, ['--watch', 'server/index.mjs'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }),
]
const stop = () => { procs.forEach((p) => p.kill()); process.exit() }
procs.forEach((p) => p.on('exit', stop))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
