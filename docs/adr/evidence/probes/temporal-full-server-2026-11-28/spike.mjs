// B-195 spike: does Temporal's full server (temporal-server.exe 1.32.2) open a temporal.sqlite the dev server made, how
// long does it take to answer with mutual TLS on, and does it refuse clients without byway's certificate?
// Usage: node spike.mjs <temporal-server.exe> <dev-cli.exe> <spike folder> <db folder>
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import path from 'node:path';

const [server, cli, dir, dbDir] = process.argv.slice(2);
const certs = path.join(dir, 'certs');
const read = (f) => fs.readFileSync(path.join(certs, f));
const db = path.join(dbDir, 'temporal.sqlite');
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tlsArgs = (cert = 'leaf') => ['--tls', '--tls-ca-path', path.join(certs, 'ca.pem'), '--tls-cert-path', path.join(certs, `${cert}.pem`), '--tls-key-path', path.join(certs, `${cert}.key`), '--tls-server-name', 'localhost'];
const cliRun = (args, timeout = 15_000) => {
  const r = spawnSync(cli, args, { encoding: 'utf8', timeout });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(0, 3).join(' | ').slice(0, 300) };
};
const listens = (port) => new Promise((r) => { const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });
const kill = (child) => { if (child.exitCode === null) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); };
const exited = (child) => new Promise((r) => (child.exitCode !== null ? r() : child.on('exit', r)));

async function makeDevDb() {
  fs.mkdirSync(dbDir, { recursive: true });
  const dev = spawn(cli, ['server', 'start-dev', '--db-filename', db, '--ip', '127.0.0.1', '--port', '7310', '--headless', '--log-level', 'warn'], { stdio: 'ignore' });
  const t0 = Date.now();
  while (!(await listens(7310))) { if (Date.now() - t0 > 60_000) throw new Error('dev server did not listen'); await sleep(200); }
  for (let i = 0; i < 50; i++) { if (cliRun(['operator', 'cluster', 'health', '--address', '127.0.0.1:7310']).code === 0) break; await sleep(200); }
  log('dev server up after', Date.now() - t0, 'ms');
  log('dev: start a workflow', JSON.stringify(cliRun(['workflow', 'start', '--address', '127.0.0.1:7310', '--task-queue', 'spike', '--type', 'SpikeWf', '--workflow-id', 'spike-1'])));
  kill(dev);
  await exited(dev);
  await sleep(500);
  log('dev db files', fs.readdirSync(dbDir).map((f) => `${f} ${fs.statSync(path.join(dbDir, f)).size}`).join(', '));
}

async function startFull(label) {
  const out = fs.openSync(path.join(dir, `server-${label}.log`), 'w');
  const t0 = Date.now();
  const child = spawn(server, ['--config-file', path.join(dir, 'server.yaml'), '--allow-no-auth', 'start'], { stdio: ['ignore', out, out] });
  let ready = -1;
  while (Date.now() - t0 < 180_000 && child.exitCode === null) {
    if ((await listens(7300)) && cliRun(['operator', 'cluster', 'health', '--address', '127.0.0.1:7300', ...tlsArgs()], 5_000).code === 0) { ready = Date.now() - t0; break; }
    await sleep(250);
  }
  log(`${label}: ${ready >= 0 ? `healthy over mutual TLS after ${ready} ms` : `not healthy (exit ${child.exitCode})`}`);
  return child;
}

async function checks() {
  log('describe spike-1 over TLS', JSON.stringify(cliRun(['workflow', 'describe', '--address', '127.0.0.1:7300', '--workflow-id', 'spike-1', ...tlsArgs()])));
  log('namespaces', JSON.stringify(cliRun(['operator', 'namespace', 'list', '--address', '127.0.0.1:7300', ...tlsArgs()])));
  log('plain-text client', JSON.stringify(cliRun(['operator', 'cluster', 'health', '--address', '127.0.0.1:7300'], 8_000)));
  log('TLS client with no certificate', JSON.stringify(cliRun(['operator', 'cluster', 'health', '--address', '127.0.0.1:7300', '--tls', '--tls-ca-path', path.join(certs, 'ca.pem'), '--tls-server-name', 'localhost'], 8_000)));
  log('TLS client with another CA\'s certificate', JSON.stringify(cliRun(['operator', 'cluster', 'health', '--address', '127.0.0.1:7300', ...tlsArgs('other')], 8_000)));
  for (const port of [7300, 7301, 7302, 7303, 6300, 6301, 6302, 6303, 7243, 8000, 7936]) {
    if (!(await listens(port))) { log(`port ${port}: not listening`); continue; }
    const verdict = await new Promise((r) => {
      const s = tls.connect({ host: '127.0.0.1', port, servername: 'localhost', ca: read('ca.pem'), ALPNProtocols: ['h2'] }, () => { r(`TLS without a client cert: handshake done (authorized=${s.authorized})`); s.destroy(); });
      s.setTimeout(3000, () => { r('TLS: no answer in 3 s'); s.destroy(); });
      s.on('error', (e) => r(`TLS without a client cert: ${e.code ?? e.message}`));
    });
    log(`port ${port}: listening; ${verdict}`);
  }
}

if (!fs.existsSync(db)) await makeDevDb();
let child = await startFull('first');
await checks();
kill(child); await exited(child);
child = await startFull('second');
kill(child); await exited(child);
fs.rmSync(dbDir + '-fresh', { recursive: true, force: true });
log('done');
