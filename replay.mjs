// End-to-end deterministic build (--build) and offline clean-room verification
// for knolo-pack-substation-grid-island-switch.
// Pins: @knolo/box@0.1.4, @knolo/cli@6.2.14, @knolo/core@6.2.8, @knolo/mcp@0.2.7.
// A receipt is an integrity check; it does not prove an external claim is true.
// Apache-2.0.
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ROOT_DIR, StdioMcpClient, buildAndExportPack, cliReceiptCite, cliReceiptExport, cliReceiptVerify, verifyReceiptIntegrityLayer,
} from './src/knolo-harness.mjs';
import {
  CANONICAL_QUERY, PACK_SLUG, PARTIAL_QUERY, RECEIPT_DISCLAIMER, REQUIRED_RULE_IDS, assemblePolicyFromChunks, parseRuleChunk,
} from './src/rules.mjs';
import { combineIntegrityAndDecision, evaluateSubstationCase } from './src/checker.mjs';
import { runExhaustiveOracle } from './src/oracle.mjs';

const CORPUS_DIR = path.join(ROOT_DIR, 'corpus');
const CASES_DIR = path.join(ROOT_DIR, 'cases');
const PROOF_DIR = path.join(ROOT_DIR, 'proof');
const PACK_FILE = `${PACK_SLUG}.knolo`;
const PACK_PATH = path.join(PROOF_DIR, PACK_FILE);
const POLICY_PATH = path.join(PROOF_DIR, 'policy.json');
const EXPORT_REPORT_PATH = path.join(PROOF_DIR, 'export-report.json');
const PINS_PATH = path.join(PROOF_DIR, 'pins.json');
const OUTPUT_PATH = path.join(PROOF_DIR, 'output.json');
const VERIFY_OUT_PATH = path.join(PROOF_DIR, 'verify.output.json');
const CITE_OUT_PATH = path.join(PROOF_DIR, 'cite.output.json');

const RECEIPT_SPECS = [
  { name: 'full-policy', bundleFile: 'full-policy.receipt.json', query: CANONICAL_QUERY, limit: 8, expectedHitCount: 5, expectComplete: true },
  { name: 'partial-policy', bundleFile: 'partial-policy.receipt.json', query: PARTIAL_QUERY, limit: 2, expectedHitCount: 2, expectComplete: false },
];

async function runMcpSession({ packPath, policyPath, sha256, stateRoot, auditDir, workDir }) {
  await mkdir(auditDir, { recursive: true });
  const mcpConfigPath = path.join(workDir, 'knolo-mcp.json');
  const mcpConfig = {
    agentId: `${PACK_SLUG}-verifier`,
    sessionId: `knolo-${PACK_SLUG}-session`,
    auditDir,
    mounts: [{ id: PACK_SLUG, path: packPath, sha256, stateRoot, policyPath, agents: [`${PACK_SLUG}-verifier`], principal: 'box:reader' }],
  };
  await writeFile(mcpConfigPath, `${JSON.stringify(mcpConfig, null, 2)}\n`, 'utf8');
  const client = new StdioMcpClient(mcpConfigPath);
  const captured = [];
  try {
    const init = await client.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: `knolo-pack-${PACK_SLUG}`, version: '1.0.0' } });
    assert.ok(init?.serverInfo?.name);
    client.notify('notifications/initialized', {});
    const verifyTool = await client.callTool('knolo_verify', { imageId: PACK_SLUG });
    assert.equal(verifyTool.results[0].valid, true);
    assert.equal(verifyTool.results[0].byteSha256, sha256);

    for (const spec of RECEIPT_SPECS) {
      const search = await client.callTool('knolo_search', { query: spec.query, imageIds: [PACK_SLUG], limit: spec.limit });
      assert.equal(search.hits.length, spec.expectedHitCount);
      const receiptId = search.hits[0].receiptId;
      assert.match(receiptId, /^qr_[a-f0-9]{24}$/);
      const fetchedRuleIds = [];
      for (const hit of search.hits) {
        const fetched = await client.callTool('knolo_get', { imageId: hit.imageId, objectId: hit.objectId, stateRoot: hit.stateRoot });
        fetchedRuleIds.push(parseRuleChunk(fetched.content).ruleId);
      }
      fetchedRuleIds.sort();
      if (spec.expectComplete) assert.deepEqual(fetchedRuleIds, REQUIRED_RULE_IDS);
      else assert.ok(fetchedRuleIds.length < REQUIRED_RULE_IDS.length);
      captured.push({ spec, receiptId, fetchedRuleIds });
    }
    assert.notEqual(captured[0].receiptId, captured[1].receiptId, 'Each search must produce a separate receiptId');
  } finally {
    await client.close();
  }
  return { mcpConfigPath, captured };
}

function sanitizeExportReport(report) {
  return {
    ok: report.ok, license: report.license, findings: report.findings, overrides: report.overrides,
    images: report.images.map((img) => ({ scope: img.scope, file: `proof/${PACK_FILE}`, sha256: img.sha256, stateRoot: img.stateRoot, bytes: img.bytes })),
  };
}

async function evaluateAllCases(assembledPolicy, receiptCheck) {
  const names = (await readdir(CASES_DIR)).filter((f) => f.endsWith('.json')).sort();
  const results = [];
  for (const name of names) {
    const rawCase = JSON.parse(await readFile(path.join(CASES_DIR, name), 'utf8'));
    const decision = evaluateSubstationCase(assembledPolicy, rawCase);
    const combined = combineIntegrityAndDecision(receiptCheck, decision);
    assert.equal(combined.finalVerdict, rawCase.expectedVerdict, `case ${name}: verdict mismatch`);
    results.push({ caseFile: `cases/${name}`, caseId: rawCase.caseId, expectedVerdict: rawCase.expectedVerdict, actualVerdict: combined.finalVerdict, receiptOk: receiptCheck.ok, findingsCount: decision.findings.length });
  }
  return results;
}

export async function runBuild() {
  const workDir = await mkdtemp(path.join(os.tmpdir(), `knolo-${PACK_SLUG}-build-`));
  try {
    await mkdir(PROOF_DIR, { recursive: true });
    for (const spec of RECEIPT_SPECS) await rm(path.join(PROOF_DIR, spec.bundleFile), { force: true });
    const built = await buildAndExportPack({ corpusDir: CORPUS_DIR, expectedChunkCount: REQUIRED_RULE_IDS.length, workDir });
    await copyFile(built.exportedPackPath, PACK_PATH);
    await writeFile(POLICY_PATH, built.policyJson, 'utf8');
    await writeFile(EXPORT_REPORT_PATH, `${JSON.stringify(sanitizeExportReport(built.exportReport), null, 2)}\n`, 'utf8');

    const pinsManifest = {
      packName: `knolo-pack-${PACK_SLUG}`, canonicalQuery: CANONICAL_QUERY, partialQuery: PARTIAL_QUERY,
      license: 'Apache-2.0', allowPrivateUsed: false, disclaimer: RECEIPT_DISCLAIMER,
      pack: `proof/${PACK_FILE}`, policy: 'proof/policy.json', exportReport: 'proof/export-report.json',
      sha256: built.sha256, stateRoot: built.stateRoot, bytes: built.bytes.length, chunks: built.chunks,
      findings: [], overrides: [],
      toolVersions: { '@knolo/box': '0.1.4', '@knolo/cli': '6.2.14', '@knolo/core': '6.2.8', '@knolo/mcp': '0.2.7' },
    };

    const { mcpConfigPath, captured } = await runMcpSession({ packPath: PACK_PATH, policyPath: POLICY_PATH, sha256: built.sha256, stateRoot: built.stateRoot, auditDir: path.join(workDir, 'audit'), workDir });
    const receiptsOut = {};
    for (const item of captured) {
      const bundlePath = path.join(PROOF_DIR, item.spec.bundleFile);
      assert.equal((await cliReceiptExport({ receiptId: item.receiptId, mcpConfigPath, outPath: bundlePath, redact: true })).ok, true);
      const ver = await cliReceiptVerify(bundlePath, PACK_PATH);
      assert.equal(ver.ok, true);
      assert.equal(ver.json.ok, true);
      assert.equal(ver.json.redactedCaller, true);
      const cite = await cliReceiptCite(bundlePath, PACK_PATH);
      assert.equal(cite.ok, true);
      assert.equal(cite.json.version, 'knolo-verified-answer-v1');
      if (item.spec.name === 'full-policy') {
        await writeFile(VERIFY_OUT_PATH, `${JSON.stringify(ver.json, null, 2)}\n`, 'utf8');
        await writeFile(CITE_OUT_PATH, `${JSON.stringify(cite.json, null, 2)}\n`, 'utf8');
      }
      receiptsOut[item.spec.name] = { bundleFile: `proof/${item.spec.bundleFile}`, packFile: `proof/${PACK_FILE}`, query: item.spec.query, limit: item.spec.limit, retrievedRuleIds: item.fetchedRuleIds, verify: ver.json, cite: cite.json };
    }

    const fullIntegrity = await verifyReceiptIntegrityLayer({ bundlePath: path.join(PROOF_DIR, 'full-policy.receipt.json'), packPath: PACK_PATH, expectedSha256: built.sha256, expectedStateRoot: built.stateRoot });
    const fullAssembled = assemblePolicyFromChunks(fullIntegrity.citedChunkTexts);
    const caseResults = await evaluateAllCases(fullAssembled, fullIntegrity);
    const oracleReport = runExhaustiveOracle(fullAssembled, evaluateSubstationCase);

    const partialIntegrity = await verifyReceiptIntegrityLayer({ bundlePath: path.join(PROOF_DIR, 'partial-policy.receipt.json'), packPath: PACK_PATH, expectedSha256: built.sha256, expectedStateRoot: built.stateRoot });
    const partialAssembled = assemblePolicyFromChunks(partialIntegrity.citedChunkTexts);
    const cleanCase = JSON.parse(await readFile(path.join(CASES_DIR, 'approved-closed-transition-island.json'), 'utf8'));
    const partialDecision = combineIntegrityAndDecision(partialIntegrity, evaluateSubstationCase(partialAssembled, cleanCase));
    assert.equal(partialDecision.finalVerdict, 'ABSTAIN_INCOMPLETE_POLICY');

    await writeFile(PINS_PATH, `${JSON.stringify(pinsManifest, null, 2)}\n`, 'utf8');
    await writeFile(OUTPUT_PATH, `${JSON.stringify({
      disclaimer: RECEIPT_DISCLAIMER, pins: pinsManifest, receipts: receiptsOut, oracle: oracleReport,
      partialReceiptAbstainProof: { receiptVerifyOk: partialIntegrity.ok, retrievedRuleIds: partialAssembled.retrievedRuleIds, missingRuleIds: partialAssembled.missingRuleIds, policyDecisionVerdict: partialDecision.finalVerdict },
      caseResults,
    }, null, 2)}\n`, 'utf8');
    console.log(`Built ${PACK_FILE}: sha256=${built.sha256} stateRoot=${built.stateRoot} (${built.chunks} chunks, ${built.bytes.length} bytes, oracle=${oracleReport.statesChecked} states)`);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

export async function runVerify() {
  const workDir = await mkdtemp(path.join(os.tmpdir(), `knolo-${PACK_SLUG}-verify-`));
  try {
    const committedPins = JSON.parse(await readFile(PINS_PATH, 'utf8'));
    const committedOutput = JSON.parse(await readFile(OUTPUT_PATH, 'utf8'));
    const committedBytes = await readFile(PACK_PATH);
    const committedPolicy = await readFile(POLICY_PATH, 'utf8');

    const rebuilt = await buildAndExportPack({ corpusDir: CORPUS_DIR, expectedChunkCount: REQUIRED_RULE_IDS.length, workDir });
    assert.equal(Buffer.compare(rebuilt.bytes, committedBytes), 0);
    assert.equal(rebuilt.sha256, committedPins.sha256);
    assert.equal(rebuilt.stateRoot, committedPins.stateRoot);
    assert.equal(committedPolicy, rebuilt.policyJson);

    const { mcpConfigPath, captured } = await runMcpSession({ packPath: PACK_PATH, policyPath: POLICY_PATH, sha256: rebuilt.sha256, stateRoot: rebuilt.stateRoot, auditDir: path.join(workDir, 'audit'), workDir });
    for (const item of captured) {
      const freshBundle = path.join(workDir, `fresh-${item.spec.bundleFile}`);
      assert.equal((await cliReceiptExport({ receiptId: item.receiptId, mcpConfigPath, outPath: freshBundle, redact: true })).ok, true);
      assert.equal((await cliReceiptVerify(freshBundle, PACK_PATH)).ok, true);
      assert.equal((await cliReceiptCite(freshBundle, PACK_PATH)).ok, true);
    }

    for (const spec of RECEIPT_SPECS) {
      const bundlePath = path.join(PROOF_DIR, spec.bundleFile);
      const ver = await cliReceiptVerify(bundlePath, PACK_PATH);
      assert.equal(ver.ok, true);
      assert.deepEqual(ver.json, committedOutput.receipts[spec.name].verify);
      const cite = await cliReceiptCite(bundlePath, PACK_PATH);
      assert.equal(cite.ok, true);
      assert.deepEqual(cite.json, committedOutput.receipts[spec.name].cite);
    }

    const fullBundlePath = path.join(PROOF_DIR, 'full-policy.receipt.json');
    const badObj = JSON.parse(await readFile(fullBundlePath, 'utf8'));
    badObj.receipt.recordDigest = `sha256-${'0'.repeat(64)}`;
    const badBundlePath = path.join(workDir, 'tampered.receipt.json');
    await writeFile(badBundlePath, `${JSON.stringify(badObj, null, 2)}\n`, 'utf8');
    assert.equal((await cliReceiptVerify(badBundlePath, PACK_PATH)).ok, false);

    const badPack = Buffer.from(committedBytes);
    badPack[badPack.length - 1] ^= 0xff;
    const badPackPath = path.join(workDir, 'tampered.knolo');
    await writeFile(badPackPath, badPack);
    assert.equal((await cliReceiptVerify(fullBundlePath, badPackPath)).ok, false);

    const fullIntegrity = await verifyReceiptIntegrityLayer({ bundlePath: fullBundlePath, packPath: PACK_PATH, expectedSha256: committedPins.sha256, expectedStateRoot: committedPins.stateRoot });
    const fullAssembled = assemblePolicyFromChunks(fullIntegrity.citedChunkTexts);
    const caseResults = await evaluateAllCases(fullAssembled, fullIntegrity);
    assert.deepEqual(caseResults, committedOutput.caseResults);
    const oracleReport = runExhaustiveOracle(fullAssembled, evaluateSubstationCase);

    console.log(JSON.stringify({ ok: true, pack: committedPins.pack, sha256: committedPins.sha256, stateRoot: committedPins.stateRoot, byteIdenticalRebuild: true, tamperedReceiptRejected: true, tamperedPackRejected: true, casesVerified: caseResults.length, oracleStatesChecked: oracleReport.statesChecked, disclaimer: RECEIPT_DISCLAIMER }, null, 2));
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  if (process.argv.includes('--build')) await runBuild();
  else await runVerify();
}
