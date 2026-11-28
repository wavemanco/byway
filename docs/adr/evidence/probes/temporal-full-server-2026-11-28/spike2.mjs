// B-195 spike, second part: after a start, does the dev server's pending workflow task reach matching (the second start
// logged "Not enough hosts" just after health), and does each gRPC port refuse a TLS client with no certificate or another
// CA's once it sends data (TLS 1.3 finishes the client's handshake before the server checks its certificate)?
// Usage: node spike2.mjs <temporal-server.exe> <dev-cli.exe> <spike folder>
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import path from 'node:path';

const [server, cli, dir] = process.argv.slice(2);
const certs = path.join(dir, 'certs');
const read = (f) => fs.readFileSync(path.join(certs, f));
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tlsArgs = ['--tls', '--tls-ca-path', path.join(certs, 'ca.pem'), '--tls-cert-path', path.join(certs, 'leaf.pem'), '--tls-key-path', path.join(certs, 'leaf.key'), '--tls-server-name', 'localhost'];
const cliRun = (args, timeout = 15_000) => {
  const r = spawnSync(cli, args, { encoding: 'utf8', timeout });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(0, 12).join(' | ').slice(0, 900) };
};
const listens = (port) => new Promise((r) => { const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });

const out = fs.openSync(path.join(dir, 'server-third.log'), 'w');
const t0 = Date.now();
const child = spawn(server, ['--config-file', path.join(dir, 'server.yaml'), '--allow-no-auth', 'start'], { stdio: ['ignore', out, out] });
while (!((await listens(7300)) && cliRun(['operator', 'cluster', 'health', '--address', '127.0.0.1:7300', ...tlsArgs], 5_000).code === 0)) {
  if (Date.now() - t0 > 180_000 || child.exitCode !== null) throw new Error('not healthy');
  await sleep(250);
}
log('healthy after', Date.now() - t0, 'ms; waiting 15 s');
await sleep(15_000);
log('task queue spike', JSON.stringify(cliRun(['task-queue', 'describe', '--address', '127.0.0.1:7300', '--task-queue', 'spike', ...tlsArgs])));
log('describe spike-1', JSON.stringify(cliRun(['workflow', 'describe', '--address', '127.0.0.1:7300', '--workflow-id', 'spike-1', ...tlsArgs])));

// HTTP/2's client preface, then wait for the server's answer: a settings frame means it took the connection.
const PREFACE = Buffer.concat([Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n'), Buffer.from([0, 0, 0, 4, 0, 0, 0, 0, 0])]);
const tryPort = (port, cert) => new Promise((r) => {
  const opts = { host: '127.0.0.1', port, servername: 'localhost', ca: read('ca.pem'), ALPNProtocols: ['h2'] };
  if (cert) Object.assign(opts, { cert: read(`${cert}.pem`), key: read(`${cert}.key`) });
  const s = tls.connect(opts, () => s.write(PREFACE));
  let got = 0;
  s.on('data', (d) => { got += d.length; });
  s.setTimeout(3000, () => { r(got ? `took the connection (${got} bytes back, ${s.getProtocol()})` : `no answer in 3 s (${s.getProtocol()})`); s.destroy(); });
  s.on('error', (e) => r(`refused: ${e.code ?? e.message}`));
  s.on('close', () => r(got ? `closed after ${got} bytes` : 'closed with nothing back'));
});
for (const port of [7300, 7301, 7302, 7303])
  for (const cert of [undefined, 'other', 'leaf']) log(`port ${port}, ${cert ? `${cert} certificate` : 'no certificate'}:`, await tryPort(port, cert));
spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
await sleep(500);
const lines = fs.readFileSync(path.join(dir, 'server-third.log'), 'utf8').split('\n').filter(Boolean);
const counts = {};
for (const l of lines) { try { const j = JSON.parse(l); const k = `${j.level}: ${j.msg} ${j.error ?? ''}`.slice(0, 160); counts[k] = (counts[k] ?? 0) + 1; } catch { counts[l.slice(0, 120)] = (counts[l.slice(0, 120)] ?? 0) + 1; } }
log('server log', JSON.stringify(counts));
