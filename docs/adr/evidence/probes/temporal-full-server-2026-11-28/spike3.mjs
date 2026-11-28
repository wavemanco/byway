// B-195 spike, third part: certificates passed in the environment (no key file on disk), on a fresh temporal.sqlite:
// does the server make its schema, how long to health, is "default" there, and can a client create it?
// Usage: node spike3.mjs <temporal-server.exe> <dev-cli.exe> <spike folder> <fresh db folder>
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';

const [server, cli, dir, dbDir] = process.argv.slice(2);
const certs = path.join(dir, 'certs');
const b64 = (f) => fs.readFileSync(path.join(certs, f)).toString('base64');
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tlsArgs = ['--tls', '--tls-ca-path', path.join(certs, 'ca.pem'), '--tls-cert-path', path.join(certs, 'leaf.pem'), '--tls-key-path', path.join(certs, 'leaf.key'), '--tls-server-name', 'localhost'];
const cliRun = (args, timeout = 15_000) => {
  const r = spawnSync(cli, args, { encoding: 'utf8', timeout });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(0, 4).join(' | ').slice(0, 400) };
};
const listens = (port) => new Promise((r) => { const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });

fs.rmSync(dbDir, { recursive: true, force: true });
fs.mkdirSync(dbDir, { recursive: true });
for (const label of ['fresh', 'again']) {
  const out = fs.openSync(path.join(dir, `server-${label}.log`), 'w');
  const t0 = Date.now();
  const env = { ...process.env, T_CERT: b64('leaf.pem'), T_KEY: b64('leaf.key'), T_CA: b64('ca.pem') };
  const child = spawn(server, ['--config-file', path.join(dir, 'server-mem.yaml'), '--allow-no-auth', 'start'], { stdio: ['ignore', out, out], env });
  let ready = -1;
  while (Date.now() - t0 < 180_000 && child.exitCode === null) {
    if ((await listens(7300)) && cliRun(['operator', 'cluster', 'health', '--address', '127.0.0.1:7300', ...tlsArgs], 5_000).code === 0) { ready = Date.now() - t0; break; }
    await sleep(250);
  }
  log(`${label}: ${ready >= 0 ? `healthy after ${ready} ms` : `not healthy (exit ${child.exitCode})`}`);
  if (ready >= 0) {
    log('namespaces', JSON.stringify(cliRun(['operator', 'namespace', 'list', '--address', '127.0.0.1:7300', ...tlsArgs])));
    if (label === 'fresh') {
      const t1 = Date.now();
      log('create default', JSON.stringify(cliRun(['operator', 'namespace', 'create', '--address', '127.0.0.1:7300', '--namespace', 'default', '--retention', '72h', ...tlsArgs])));
      for (let i = 0; i < 60; i++) { if (cliRun(['workflow', 'start', '--address', '127.0.0.1:7300', '--task-queue', 'spike', '--type', 'SpikeWf', '--workflow-id', 'spike-2', ...tlsArgs]).code === 0) break; await sleep(500); }
      log('a workflow started in default after', Date.now() - t1, 'ms');
    } else log('describe spike-2', JSON.stringify(cliRun(['workflow', 'describe', '--address', '127.0.0.1:7300', '--workflow-id', 'spike-2', ...tlsArgs])));
  }
  spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(800);
}
log('db files', fs.readdirSync(dbDir).map((f) => `${f} ${fs.statSync(path.join(dbDir, f)).size}`).join(', '));
const errs = fs.readFileSync(path.join(dir, 'server-fresh.log'), 'utf8').split('\n').filter((l) => /"level":"(error|fatal)"/.test(l)).map((l) => JSON.parse(l)).map((j) => `${j.msg} ${j.error ?? ''}`.slice(0, 160));
log('fresh errors', JSON.stringify([...new Set(errs)]));
