// Pure-ASCII, zero-secret, zero-host-path, and Apache-2.0 publish audit for
// knolo-pack-substation-grid-island-switch.
// Apache-2.0.
import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkKnowledgePublishV5, mountKnowledgeImageV5 } from '@knolo/core';
import { sha256Hex } from '../src/rules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

const SECRET_PATTERNS = [
  { name: 'private-key-header', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { name: 'github-pat', re: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { name: 'openai-key', re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'windows-home-path', re: /[A-Za-z]:(?:\\{1,2}|[/])Users(?:\\{1,2}|[/])[^\\/\s"']+/i },
  { name: 'windows-workspace-path', re: /[A-Za-z]:(?:\\{1,2}|[/])workspace(?:\\{1,2}|[/])/i },
  { name: 'unix-home-path', re: /\/(?:Users|home)\/[A-Za-z0-9._-]+\// },
];

async function walkFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.knolo-tmp') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walkFiles(full)));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

export async function runPackAudit() {
  const files = await walkFiles(repoRoot);
  const findings = [];
  for (const file of files) {
    const rel = path.relative(repoRoot, file).split(path.sep).join('/');
    if (rel.endsWith('.knolo') || rel.endsWith('.v5') || rel === 'package-lock.json') continue;
    const buf = await readFile(file);
    for (let i = 0; i < buf.length; i += 1) {
      if (buf[i] > 0x7f) { findings.push({ file: rel, rule: `non-ascii-byte-0x${buf[i].toString(16)}-at-${i}` }); break; }
    }
    const text = buf.toString('utf8');
    if (rel !== 'scripts/audit-pack.mjs') {
      for (const pat of SECRET_PATTERNS) { if (pat.re.test(text)) findings.push({ file: rel, rule: pat.name }); }
      if (/['"]--allow-private['"]/.test(text) && rel !== 'README.md' && rel !== 'PACK_SUBMISSION_DRAFT.md') {
        findings.push({ file: rel, rule: 'allow-private-flag-forbidden' });
      }
    }
  }
  assert.deepEqual(findings, [], `Audit findings: ${JSON.stringify(findings)}`);

  const licenseText = await readFile(path.join(repoRoot, 'LICENSE'), 'utf8');
  assert.match(licenseText, /Apache License/);
  assert.match(licenseText, /Version 2\.0, January 2004/);

  const pins = JSON.parse(await readFile(path.join(repoRoot, 'proof', 'pins.json'), 'utf8'));
  const imgPath = path.join(repoRoot, pins.pack);
  const bytes = await readFile(imgPath);
  assert.ok((await stat(imgPath)).size > 0);
  assert.equal(sha256Hex(bytes), pins.sha256);
  const mounted = mountKnowledgeImageV5(bytes);
  assert.equal(mounted.stateRoot, pins.stateRoot);

  const publishReport = checkKnowledgePublishV5(bytes, { license: 'Apache-2.0', allowPrivate: false });
  assert.equal(publishReport.ok, true);
  assert.equal(publishReport.findings.length, 0);
  assert.deepEqual(publishReport.scopes, ['files']);
  assert.deepEqual(publishReport.overrides, []);

  return {
    ok: true,
    pureAscii: true,
    license: 'Apache-2.0',
    allowPrivateUsed: false,
    filesScanned: files.length,
    findingsCount: 0,
    pack: pins.pack,
    sha256: pins.sha256,
    stateRoot: mounted.stateRoot,
    chunks: publishReport.chunks,
    bytes: bytes.length,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) console.log(JSON.stringify(await runPackAudit(), null, 2));
