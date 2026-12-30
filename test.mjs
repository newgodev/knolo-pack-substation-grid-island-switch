// Offline test suite for knolo-pack-substation-grid-island-switch.
// Covers Layer 1 verify/cite & separate receipts, Layer 2 synthetic substation cases,
// independent 3,072-state specification oracle, receipt-vs-claim separation,
// tamper fail-closed checks, and adversarial untrusted inputs (incl. stripped DOMException
// on null & Object.prototype and handled rejected Promise) with ZERO Object.prototype mutation.
// Apache-2.0.
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ROOT_DIR, cliReceiptCite, cliReceiptVerify, verifyReceiptIntegrityLayer } from './src/knolo-harness.mjs';
import { RECEIPT_DISCLAIMER, REQUIRED_RULE_IDS, assemblePolicyFromChunks } from './src/rules.mjs';
import { combineIntegrityAndDecision, evaluateSubstationCase } from './src/checker.mjs';
import { runExhaustiveOracle } from './src/oracle.mjs';

const pins = JSON.parse(await readFile(path.join(ROOT_DIR, 'proof', 'pins.json'), 'utf8'));
const packPath = path.join(ROOT_DIR, pins.pack);
const fullReceiptPath = path.join(ROOT_DIR, 'proof', 'full-policy.receipt.json');
const partialReceiptPath = path.join(ROOT_DIR, 'proof', 'partial-policy.receipt.json');

async function loadAssembledPolicy() {
  const integrity = await verifyReceiptIntegrityLayer({ bundlePath: fullReceiptPath, packPath, expectedSha256: pins.sha256, expectedStateRoot: pins.stateRoot });
  assert.equal(integrity.ok, true);
  const assembled = assemblePolicyFromChunks(integrity.citedChunkTexts);
  assert.equal(assembled.complete, true);
  assert.deepEqual(assembled.retrievedRuleIds, REQUIRED_RULE_IDS);
  return { integrity, assembled };
}

test('Layer 1: committed full & partial receipts pass knolo receipt verify/cite with separate receiptIds and exact pin parity', async () => {
  const verFull = await cliReceiptVerify(fullReceiptPath, packPath);
  assert.equal(verFull.ok, true);
  assert.equal(verFull.json.ok, true);
  assert.equal(verFull.json.byteSha256, pins.sha256);
  assert.equal(verFull.json.stateRoot, pins.stateRoot);
  assert.equal(verFull.json.redactedCaller, true);

  const verPart = await cliReceiptVerify(partialReceiptPath, packPath);
  assert.equal(verPart.ok, true);
  assert.equal(verPart.json.ok, true);
  assert.notEqual(verFull.json.receiptId, verPart.json.receiptId);

  const cite = await cliReceiptCite(fullReceiptPath, packPath);
  assert.equal(cite.ok, true);
  assert.equal(cite.json.version, 'knolo-verified-answer-v1');
  assert.equal(cite.json.pack.byteSha256, pins.sha256);
  assert.equal(cite.json.pack.stateRoot, pins.stateRoot);
});

test('Layer 2: all 8 synthetic substation switching cases (incl. stale SCADA, truncated log & duplicate breaker) match expected verdicts', async () => {
  const { integrity, assembled } = await loadAssembledPolicy();
  const files = (await readdir(path.join(ROOT_DIR, 'cases'))).filter((f) => f.endsWith('.json')).sort();
  assert.equal(files.length, 8);
  for (const file of files) {
    const c = JSON.parse(await readFile(path.join(ROOT_DIR, 'cases', file), 'utf8'));
    const decision = evaluateSubstationCase(assembled, c);
    assert.equal(decision.ok, true, `${file}: expected ok=true`);
    assert.equal(decision.disclaimer, RECEIPT_DISCLAIMER);
    assert.equal(combineIntegrityAndDecision(integrity, decision).finalVerdict, c.expectedVerdict, `${file}: verdict mismatch`);
  }
});

test('Independent substation switching oracle cross-check: 3,072 discrete states achieve 0 mismatches', async () => {
  const { assembled } = await loadAssembledPolicy();
  const report = runExhaustiveOracle(assembled, evaluateSubstationCase);
  assert.equal(report.statesChecked, 3072);
  assert.equal(report.mismatches, 0);
});

test('Receipt vs claim boundary: valid partial receipt (limit=2) yields ABSTAIN_INCOMPLETE_POLICY', async () => {
  const partialIntegrity = await verifyReceiptIntegrityLayer({ bundlePath: partialReceiptPath, packPath, expectedSha256: pins.sha256, expectedStateRoot: pins.stateRoot });
  assert.equal(partialIntegrity.ok, true);
  const partialAssembled = assemblePolicyFromChunks(partialIntegrity.citedChunkTexts);
  assert.equal(partialAssembled.complete, false);
  const clean = JSON.parse(await readFile(path.join(ROOT_DIR, 'cases', 'approved-closed-transition-island.json'), 'utf8'));
  assert.equal(combineIntegrityAndDecision(partialIntegrity, evaluateSubstationCase(partialAssembled, clean)).finalVerdict, 'ABSTAIN_INCOMPLETE_POLICY');
});

test('Fail-closed tamper checks: tampered receipt digest, tampered .knolo pack, and wrong pin all fail closed', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'knolo-substation-tamper-'));
  try {
    const bundle = JSON.parse(await readFile(fullReceiptPath, 'utf8'));
    bundle.receipt.recordDigest = `sha256-${'4'.repeat(64)}`;
    const badPath = path.join(tmp, 'bad.receipt.json');
    await writeFile(badPath, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');
    const r1 = await verifyReceiptIntegrityLayer({ bundlePath: badPath, packPath, expectedSha256: pins.sha256, expectedStateRoot: pins.stateRoot });
    assert.equal(r1.ok, false);
    assert.equal(combineIntegrityAndDecision(r1, { ok: true, verdict: 'APPROVE_ISLAND_SWITCH' }).finalVerdict, 'INTEGRITY_REJECTED');

    const badPack = Buffer.from(await readFile(packPath));
    badPack[badPack.length - 1] ^= 0x88;
    const badPackPath = path.join(tmp, 'bad.knolo');
    await writeFile(badPackPath, badPack);
    assert.equal((await cliReceiptVerify(fullReceiptPath, badPackPath)).ok, false);

    const wrongPin = await verifyReceiptIntegrityLayer({ bundlePath: fullReceiptPath, packPath, expectedSha256: 'd'.repeat(64), expectedStateRoot: pins.stateRoot });
    assert.equal(wrongPin.ok, false);
    assert.equal(combineIntegrityAndDecision(wrongPin, { ok: true, verdict: 'APPROVE_ISLAND_SWITCH' }).finalVerdict, 'INTEGRITY_REJECTED');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('Adversarial untrusted inputs: revoked Proxy, stripped DOMException (null & Object.prototype), handled rejected Promise, WeakRef, FinalizationRegistry, throwing .length/getter, sparse array, -0, NaN, __proto__', async () => {
  const { assembled } = await loadAssembledPolicy();
  const base = JSON.parse(await readFile(path.join(ROOT_DIR, 'cases', 'approved-closed-transition-island.json'), 'utf8'));

  const rev = Proxy.revocable({}, {});
  rev.revoke();
  assert.equal(evaluateSubstationCase(assembled, rev.proxy).verdict, 'INVALID_INPUT_REJECTED');

  const domNull = Object.assign(Object.setPrototypeOf(new DOMException('dom-null'), null), base);
  const domObj = Object.assign(Object.setPrototypeOf(new DOMException('dom-obj'), Object.prototype), base);
  assert.equal(evaluateSubstationCase(assembled, domNull).verdict, 'INVALID_INPUT_REJECTED');
  assert.equal(evaluateSubstationCase(assembled, domObj).verdict, 'INVALID_INPUT_REJECTED');

  const rejected = Promise.reject(new Error('rejected-fixture'));
  rejected.catch(() => {});
  assert.equal(evaluateSubstationCase(assembled, Object.assign(Object.setPrototypeOf(rejected, null), base)).verdict, 'INVALID_INPUT_REJECTED');

  assert.equal(evaluateSubstationCase(assembled, Object.assign(Object.setPrototypeOf(new WeakRef({}), Object.prototype), base)).verdict, 'INVALID_INPUT_REJECTED');
  assert.equal(evaluateSubstationCase(assembled, Object.assign(Object.setPrototypeOf(new FinalizationRegistry(() => {}), null), base)).verdict, 'INVALID_INPUT_REJECTED');
  assert.equal(evaluateSubstationCase(assembled, Object.defineProperty({ ...base }, Symbol.toStringTag, { value: 'Object' })).verdict, 'INVALID_INPUT_REJECTED');

  const trap = { ...base };
  Object.defineProperty(trap, 'scadaHeartbeatAgeSec', { enumerable: true, get() { throw new Error('boom'); } });
  assert.equal(evaluateSubstationCase(assembled, trap).verdict, 'INVALID_INPUT_REJECTED');

  const throwingLen = new Proxy([], { get(t, p, r) { if (p === 'length') throw new Error('boom-len'); return Reflect.get(t, p, r); } });
  assert.equal(evaluateSubstationCase(assembled, { ...base, breakers: throwingLen }).verdict, 'INVALID_INPUT_REJECTED');

  const sparse = [];
  sparse[10_000_000] = base.breakers[0];
  assert.equal(evaluateSubstationCase(assembled, { ...base, breakers: sparse }).verdict, 'INVALID_INPUT_REJECTED');
  assert.equal(evaluateSubstationCase(assembled, { ...base, breakers: new Array(1) }).verdict, 'INVALID_INPUT_REJECTED');

  assert.equal(evaluateSubstationCase(assembled, { ...base, scadaHeartbeatAgeSec: -0 }).verdict, 'INVALID_INPUT_REJECTED');
  assert.equal(evaluateSubstationCase(assembled, { ...base, phaseAngleDeg: Number.NaN }).verdict, 'INVALID_INPUT_REJECTED');

  const polluted = JSON.parse('{"caseId":"p","__proto__":{"polluted":1}}');
  assert.equal(evaluateSubstationCase(assembled, polluted).verdict, 'INVALID_INPUT_REJECTED');
  assert.equal(({}).polluted, undefined);

  // Plain object carrying DOMException-like field names must not false-positive.
  assert.equal(evaluateSubstationCase(assembled, { ...base, name: 'x', message: 'y', code: 1 }).verdict, 'APPROVE_ISLAND_SWITCH');
});
