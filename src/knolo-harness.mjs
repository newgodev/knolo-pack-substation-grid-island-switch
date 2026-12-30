// Layer 1: Offline @knolo/box@0.1.4, @knolo/mcp@0.2.7 stdio JSON-RPC, and
// @knolo/cli@6.2.14 receipt export/verify/cite harness.
// A receipt is an integrity check; it does not prove an external claim is true.
// Apache-2.0.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkKnowledgePublishV5, mountKnowledgeImageV5 } from '@knolo/core';
import { PACK_SLUG, RECEIPT_DISCLAIMER, sha256Hex } from './rules.mjs';

const execFileAsync = promisify(execFile);

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KNOLO_BOX_BIN = path.join(ROOT_DIR, 'node_modules', '@knolo', 'box', 'bin', 'knolo-box.mjs');
export const KNOLO_CLI_BIN = path.join(ROOT_DIR, 'node_modules', '@knolo', 'cli', 'bin', 'knolo.mjs');
export const KNOLO_MCP_BIN = path.join(ROOT_DIR, 'node_modules', '@knolo', 'mcp', 'bin', 'knolo-mcp.mjs');

export async function runNode(scriptPath, args, cwd = ROOT_DIR, envOverride = null) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [scriptPath, ...args], {
      cwd,
      env: envOverride ? { ...process.env, ...envOverride } : process.env,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    return { ok: true, code: 0, stdout, stderr };
  } catch (error) {
    return { ok: false, code: typeof error.code === 'number' ? error.code : 1, stdout: error.stdout ?? '', stderr: error.stderr ?? error.message ?? '' };
  }
}

export async function buildAndExportPack({ corpusDir, expectedChunkCount, workDir }) {
  const buildWork = path.join(workDir, `build-${PACK_SLUG}`);
  const grokHome = path.join(buildWork, 'grok');
  const boxOutput = path.join(buildWork, 'box');
  const exportDir = path.join(buildWork, 'export');
  await mkdir(grokHome, { recursive: true });

  const boxConfigPath = path.join(buildWork, 'box.config.json');
  const boxConfig = {
    grokHome,
    output: boxOutput,
    agentId: `${PACK_SLUG}-verifier`,
    agents: [`${PACK_SLUG}-verifier`],
    scopes: { files: { roots: [corpusDir] }, skills: { roots: [] }, memory: { roots: [] }, transcripts: { roots: [] } },
  };
  await writeFile(boxConfigPath, `${JSON.stringify(boxConfig, null, 2)}\n`, 'utf8');

  const env = { GROK_HOME: grokHome };
  const buildRes = await runNode(KNOLO_BOX_BIN, ['build', '--config', boxConfigPath], buildWork, env);
  if (!buildRes.ok) throw new Error(`knolo-box build failed: ${buildRes.stderr || buildRes.stdout}`);
  const strictRes = await runNode(KNOLO_BOX_BIN, ['verify', '--config', boxConfigPath, '--strict'], buildWork, env);
  if (!strictRes.ok) throw new Error(`knolo-box verify --strict failed: ${strictRes.stderr || strictRes.stdout}`);
  const exportRes = await runNode(KNOLO_BOX_BIN, ['export', '--config', boxConfigPath, '--out', exportDir, '--license', 'Apache-2.0'], buildWork, env);
  if (!exportRes.ok) throw new Error(`knolo-box export failed: ${exportRes.stderr || exportRes.stdout}`);

  const exportReport = JSON.parse(await readFile(path.join(exportDir, 'export-report.json'), 'utf8'));
  assert.equal(exportReport.ok, true);
  assert.equal(exportReport.license, 'Apache-2.0');
  assert.deepEqual(exportReport.findings, []);
  assert.deepEqual(exportReport.overrides, []);
  assert.equal(exportReport.images.length, 1);
  assert.equal(exportReport.images[0].scope, 'files');

  const exportedPackPath = path.join(exportDir, 'files.v5');
  const bytes = await readFile(exportedPackPath);
  const sha256 = sha256Hex(bytes);
  const mounted = mountKnowledgeImageV5(bytes);
  const policyJson = await readFile(path.join(boxOutput, 'policy.json'), 'utf8');

  const publishReport = checkKnowledgePublishV5(bytes, { license: 'Apache-2.0', allowPrivate: false });
  assert.equal(publishReport.ok, true);
  assert.deepEqual(publishReport.findings, []);
  assert.deepEqual(publishReport.scopes, ['files']);
  assert.deepEqual(publishReport.overrides, []);
  assert.equal(sha256, exportReport.images[0].sha256);
  assert.equal(mounted.stateRoot, exportReport.images[0].stateRoot);
  if (typeof expectedChunkCount === 'number') assert.equal(mounted.objects.length, expectedChunkCount);

  return { exportedPackPath, bytes, sha256, stateRoot: mounted.stateRoot, chunks: mounted.objects.length, policyJson, exportReport, publishReport };
}

export class StdioMcpClient {
  constructor(configPath) {
    this.child = spawn(process.execPath, [KNOLO_MCP_BIN, '--config', configPath], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.stderr = '';

    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let idx;
      while ((idx = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) entry.reject(new Error(`MCP error ${msg.error.code}: ${msg.error.message}`));
          else entry.resolve(msg.result);
        }
      }
    });
    this.child.stdin.on('error', () => {});
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk) => { this.stderr += chunk; });
    this.child.on('error', (err) => { for (const [, e] of this.pending) { clearTimeout(e.timer); e.reject(err); } this.pending.clear(); });
    this.child.on('exit', (code) => { for (const [, e] of this.pending) { clearTimeout(e.timer); e.reject(new Error(`knolo-mcp exited ${code}: ${this.stderr}`)); } this.pending.clear(); });
  }

  request(method, params = {}, timeoutMs = 60_000) {
    if (this.child.exitCode !== null) return Promise.reject(new Error(`knolo-mcp exited ${this.child.exitCode}: ${this.stderr}`));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`MCP timeout ${method} (${timeoutMs}ms). stderr: ${this.stderr}`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  notify(method, params = {}) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  async callTool(name, args = {}) {
    const result = await this.request('tools/call', { name, arguments: args });
    if (result?.isError) throw new Error(`MCP tool ${name} error: ${result.content?.map((c) => c.text).join('\n')}`);
    const text = result?.content?.find((c) => c.type === 'text')?.text;
    assert.ok(typeof text === 'string' && text.length > 0);
    return JSON.parse(text);
  }

  async close() {
    if (this.child.exitCode !== null) return;
    await new Promise((resolve) => {
      const killer = setTimeout(() => { try { this.child.kill(); } catch {} resolve(); }, 3000);
      this.child.once('exit', () => { clearTimeout(killer); resolve(); });
      try { this.child.stdin.end(); } catch {}
    });
  }
}

export async function cliReceiptExport({ receiptId, mcpConfigPath, outPath, redact = true }) {
  const args = ['receipt', 'export', receiptId, '--config', mcpConfigPath, '--out', outPath];
  if (redact) args.push('--redact');
  return runNode(KNOLO_CLI_BIN, args);
}

export async function cliReceiptVerify(bundlePath, packPath) {
  const res = await runNode(KNOLO_CLI_BIN, ['receipt', 'verify', bundlePath, '--pack', packPath]);
  let json = null;
  try { json = JSON.parse(res.stdout); } catch { json = null; }
  return { ...res, json };
}

export async function cliReceiptCite(bundlePath, packPath) {
  const res = await runNode(KNOLO_CLI_BIN, ['receipt', 'cite', bundlePath, '--pack', packPath]);
  let json = null;
  try { json = JSON.parse(res.stdout); } catch { json = null; }
  return { ...res, json };
}

export async function verifyReceiptIntegrityLayer({ bundlePath, packPath, expectedSha256, expectedStateRoot }) {
  const bytes = await readFile(packPath);
  const actualSha256 = sha256Hex(bytes);
  if (actualSha256 !== expectedSha256) {
    return { ok: false, reason: 'pack-sha256-pin-mismatch', actualSha256, expectedSha256, disclaimer: RECEIPT_DISCLAIMER };
  }
  let mounted;
  try { mounted = mountKnowledgeImageV5(bytes); } catch { return { ok: false, reason: 'pack-mount-failed', disclaimer: RECEIPT_DISCLAIMER }; }
  if (mounted.stateRoot !== expectedStateRoot) {
    return { ok: false, reason: 'pack-stateroot-pin-mismatch', actualStateRoot: mounted.stateRoot, expectedStateRoot, disclaimer: RECEIPT_DISCLAIMER };
  }
  const verifyRes = await cliReceiptVerify(bundlePath, packPath);
  if (!verifyRes.ok || !verifyRes.json || verifyRes.json.ok !== true) {
    return { ok: false, reason: 'cli-receipt-verify-failed', exitCode: verifyRes.code, stderr: verifyRes.stderr.trim(), disclaimer: RECEIPT_DISCLAIMER };
  }
  if (verifyRes.json.byteSha256 !== expectedSha256 || verifyRes.json.stateRoot !== expectedStateRoot) {
    return { ok: false, reason: 'receipt-pin-mismatch', verify: verifyRes.json, disclaimer: RECEIPT_DISCLAIMER };
  }
  const citeRes = await cliReceiptCite(bundlePath, packPath);
  if (!citeRes.ok || !citeRes.json || citeRes.json.version !== 'knolo-verified-answer-v1') {
    return { ok: false, reason: 'cli-receipt-cite-failed', exitCode: citeRes.code, stderr: citeRes.stderr.trim(), disclaimer: RECEIPT_DISCLAIMER };
  }
  const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
  const byObjId = new Map();
  for (const obj of mounted.objects) {
    const id = typeof obj.id === 'string' ? obj.id : obj.objectId;
    const raw = obj.bytes instanceof Uint8Array ? obj.bytes : (obj.body instanceof Uint8Array ? obj.body : null);
    const text = raw ? utf8Decoder.decode(raw) : String(obj.body ?? '');
    if (typeof id === 'string') byObjId.set(id, text);
  }
  const bundle = JSON.parse(await readFile(bundlePath, 'utf8'));
  const returned = bundle?.receipt?.returned ?? [];
  const citedChunkTexts = [];
  const citedObjectIds = [];
  for (const item of returned) {
    if (typeof item?.objectId === 'string' && byObjId.has(item.objectId)) {
      citedObjectIds.push(item.objectId);
      citedChunkTexts.push(byObjId.get(item.objectId));
    }
  }
  return {
    ok: true,
    layer: 'knolo-receipt-integrity',
    byteSha256: actualSha256,
    stateRoot: mounted.stateRoot,
    verify: verifyRes.json,
    cite: citeRes.json,
    citedObjectIds,
    citedChunkTexts,
    disclaimer: RECEIPT_DISCLAIMER,
  };
}
