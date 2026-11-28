// B-195 spike: a per-start CA and leaf for the Temporal server, written into the folder named on the command line.
import { generateKeyPairSync, sign, randomBytes, X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import { createRequire } from 'node:module';

const len = (n) => {
  if (n < 128) return Buffer.from([n]);
  const h = n.toString(16);
  const b = Buffer.from(h.length % 2 ? '0' + h : h, 'hex');
  return Buffer.concat([Buffer.from([0x80 | b.length]), b]);
};
const tlv = (tag, ...parts) => { const v = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(v.length), v]); };
const seq = (...p) => tlv(0x30, ...p);
const int = (b) => tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const oid = (s) => {
  const [a, b, ...r] = s.split('.').map(Number);
  const out = [40 * a + b];
  for (let x of r) { const t = []; do { t.unshift(x & 0x7f); x = Math.floor(x / 128); } while (x); for (let i = 0; i < t.length - 1; i++) t[i] |= 0x80; out.push(...t); }
  return tlv(0x06, Buffer.from(out));
};
const utc = (d) => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
const name = (cn) => seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn)))));
const ext = (id, critical, value) => seq(oid(id), ...(critical ? [tlv(0x01, Buffer.from([0xff]))] : []), tlv(0x04, value));
const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));

function cert({ subject, issuer, publicKey, signingKey, ca }) {
  const now = Date.now();
  const exts = ca
    ? [ext('2.5.29.19', true, seq(tlv(0x01, Buffer.from([0xff])))), ext('2.5.29.15', true, tlv(0x03, Buffer.from([1, 0x06])))]
    : [
        ext('2.5.29.19', true, seq()),
        ext('2.5.29.15', true, tlv(0x03, Buffer.from([7, 0x80]))),
        ext('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'), oid('1.3.6.1.5.5.7.3.2'))),
        ext('2.5.29.17', false, seq(tlv(0x82, Buffer.from('localhost')), tlv(0x87, Buffer.from([127, 0, 0, 1])))),
      ];
  const serial = randomBytes(16); serial[0] &= 0x7f;
  const tbs = seq(tlv(0xa0, int(Buffer.from([2]))), int(serial), ECDSA_SHA256, name(issuer), seq(utc(new Date(now - 60_000)), utc(new Date(now + 7 * 864e5))), name(subject), publicKey.export({ type: 'spki', format: 'der' }), tlv(0xa3, seq(...exts)));
  const der = seq(tbs, ECDSA_SHA256, tlv(0x03, Buffer.concat([Buffer.from([0]), sign('sha256', tbs, signingKey)])));
  return `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
}

const ec = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const caKeys = ec();
const caPem = cert({ subject: 'byway engine CA', issuer: 'byway engine CA', publicKey: caKeys.publicKey, signingKey: caKeys.privateKey, ca: true });
const leafKeys = ec();
const leafPem = cert({ subject: 'byway engine', issuer: 'byway engine CA', publicKey: leafKeys.publicKey, signingKey: caKeys.privateKey, ca: false });
const leafKeyPem = leafKeys.privateKey.export({ type: 'pkcs8', format: 'pem' });
import fs from 'node:fs';
import path from 'node:path';
const out = process.argv[2];
fs.writeFileSync(path.join(out, 'ca.pem'), caPem);
fs.writeFileSync(path.join(out, 'leaf.pem'), leafPem);
fs.writeFileSync(path.join(out, 'leaf.key'), leafKeyPem);
// A second, unrelated CA and leaf: a client the server must refuse.
const otherCa = ec();
const otherLeaf = ec();
fs.writeFileSync(path.join(out, 'other.pem'), cert({ subject: 'other', issuer: 'other CA', publicKey: otherLeaf.publicKey, signingKey: otherCa.privateKey, ca: false }));
fs.writeFileSync(path.join(out, 'other.key'), otherLeaf.privateKey.export({ type: 'pkcs8', format: 'pem' }));
console.log('certs written', new X509Certificate(leafPem).checkIssued(new X509Certificate(caPem)));
