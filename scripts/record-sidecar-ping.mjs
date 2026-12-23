// Temporary CI diagnostic: how the UIA sidecar answers its first pings.
import { spawn } from 'node:child_process'
for (let i = 1; i <= 3; i++) {
  const start = Date.now()
  await new Promise((resolve) => {
    const child = spawn('resources/bin/harness-uia.exe', [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const done = (what) => { console.log(`#${i} ${Date.now() - start}ms ${what}`); child.kill(); resolve() }
    child.stdout.once('data', (data) => done(`stdout ${data.toString('hex').slice(0, 40)} ${data}`))
    child.stderr.on('data', (data) => console.log(`stderr ${data}`))
    child.on('error', (error) => done(`error ${error.message}`))
    child.on('exit', (code) => console.log(`#${i} exit ${code}`))
    setTimeout(() => done('no reply'), 25000).unref()
    child.stdin.write('{"cmd":"ping","id":1}\n')
  })
}
process.exit(0)
