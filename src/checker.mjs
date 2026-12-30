// Layer 2: Deterministic offline substation breaker interlocking, sync-check
// relay, islanding permit, and stale SCADA heartbeat fail-closed checker.
// Separate from Layer 1 receipt verification.
// Apache-2.0.
import {
  isPlainObjectSafe,
  safeArrayItem,
  safeArrayLength,
  safeBoolean,
  safeGet,
  safeIsArray,
  safeNonEmptyString,
  safeNonNegInt,
  safeString,
} from './safe-input.mjs';
import { RECEIPT_DISCLAIMER } from './rules.mjs';

const BREAKER_ID_RE = /^CB-[0-9]{3}$/;

function pickHighestPrecedence(verdicts, precedenceList) {
  let best = 'APPROVE_ISLAND_SWITCH';
  let bestRank = precedenceList.indexOf(best);
  if (bestRank === -1) bestRank = precedenceList.length;
  for (const v of verdicts) {
    const rank = precedenceList.indexOf(v);
    if (rank !== -1 && rank < bestRank) {
      best = v;
      bestRank = rank;
    }
  }
  return best;
}

export function evaluateSubstationCase(assembledPolicy, rawCase) {
  const baseMeta = { layer: 'offline-policy-decision', disclaimer: RECEIPT_DISCLAIMER };

  if (!isPlainObjectSafe(assembledPolicy) || assembledPolicy.complete !== true || !assembledPolicy.policy) {
    const missing = isPlainObjectSafe(assembledPolicy) && safeIsArray(assembledPolicy.missingRuleIds)
      ? assembledPolicy.missingRuleIds : ['unknown-policy-state'];
    return { ...baseMeta, ok: true, verdict: 'ABSTAIN_INCOMPLETE_POLICY', reason: `missing rules: ${missing.join(', ')}`, findings: [] };
  }
  const policy = assembledPolicy.policy;

  if (!isPlainObjectSafe(rawCase)) {
    return { ...baseMeta, ok: false, verdict: 'INVALID_INPUT_REJECTED', reason: 'case-must-be-plain-object', findings: [] };
  }

  const fields = {
    caseId: safeGet(rawCase, 'caseId'),
    operation: safeGet(rawCase, 'operation'),
    scadaHeartbeatAgeSec: safeGet(rawCase, 'scadaHeartbeatAgeSec'),
    scadaQualityFlag: safeGet(rawCase, 'scadaQualityFlag'),
    syncRelayHealthy: safeGet(rawCase, 'syncRelayHealthy'),
    phaseAngleDeg: safeGet(rawCase, 'phaseAngleDeg'),
    freqSlipMhz: safeGet(rawCase, 'freqSlipMhz'),
    voltageDeltaPct: safeGet(rawCase, 'voltageDeltaPct'),
    permitIssued: safeGet(rawCase, 'permitIssued'),
    dualOperatorSignoff: safeGet(rawCase, 'dualOperatorSignoff'),
    permitAgeMinutes: safeGet(rawCase, 'permitAgeMinutes'),
    islandCapacityMw: safeGet(rawCase, 'islandCapacityMw'),
    islandLoadMw: safeGet(rawCase, 'islandLoadMw'),
    autoLoadShedArmed: safeGet(rawCase, 'autoLoadShedArmed'),
    postShedLoadMw: safeGet(rawCase, 'postShedLoadMw'),
    breakers: safeGet(rawCase, 'breakers'),
  };

  for (const [k, r] of Object.entries(fields)) {
    if (!r.ok) {
      return { ...baseMeta, ok: false, verdict: 'INVALID_INPUT_REJECTED', reason: `missing-or-throwing-field:${k}`, findings: [] };
    }
  }

  const caseId = safeNonEmptyString(fields.caseId.value);
  const op = safeString(fields.operation.value);
  const hbAge = safeNonNegInt(fields.scadaHeartbeatAgeSec.value);
  const scadaQual = safeString(fields.scadaQualityFlag.value);
  const syncHealthy = safeBoolean(fields.syncRelayHealthy.value);
  const phaseDeg = safeNonNegInt(fields.phaseAngleDeg.value);
  const freqSlip = safeNonNegInt(fields.freqSlipMhz.value);
  const voltDelta = safeNonNegInt(fields.voltageDeltaPct.value);
  const permitIssued = safeBoolean(fields.permitIssued.value);
  const dualSign = safeBoolean(fields.dualOperatorSignoff.value);
  const permitAge = safeNonNegInt(fields.permitAgeMinutes.value);
  const capMw = safeNonNegInt(fields.islandCapacityMw.value);
  const loadMw = safeNonNegInt(fields.islandLoadMw.value);
  const shedArmed = safeBoolean(fields.autoLoadShedArmed.value);
  const postShedMw = safeNonNegInt(fields.postShedLoadMw.value);

  if (
    !caseId.ok || !op.ok || !hbAge.ok || !scadaQual.ok || !syncHealthy.ok ||
    !phaseDeg.ok || !freqSlip.ok || !voltDelta.ok || !permitIssued.ok ||
    !dualSign.ok || !permitAge.ok || !capMw.ok || capMw.value < 1 ||
    !loadMw.ok || !shedArmed.ok || !postShedMw.ok
  ) {
    return { ...baseMeta, ok: false, verdict: 'INVALID_INPUT_REJECTED', reason: 'invalid-top-level-parameters', findings: [] };
  }

  const breakersLen = safeArrayLength(fields.breakers.value);
  if (!breakersLen.ok) {
    return { ...baseMeta, ok: false, verdict: 'INVALID_INPUT_REJECTED', reason: `breakers:${breakersLen.reason}`, findings: [] };
  }

  const findings = [];
  const verdicts = [];

  if (!policy.allowedOperations.has(op.value)) {
    verdicts.push('ABSTAIN_INCOMPLETE_TELEMETRY');
    findings.push({ kind: 'incomplete', detail: `unknown-operation:${op.value}` });
  }
  if (breakersLen.length === 0) {
    verdicts.push('ABSTAIN_INCOMPLETE_TELEMETRY');
    findings.push({ kind: 'incomplete', detail: 'empty-breakers' });
  }

  const parsed = [];
  const byId = new Map();
  let hasUtilityTie = false;

  for (let i = 0; i < breakersLen.length; i += 1) {
    const item = safeArrayItem(fields.breakers.value, i, breakersLen.length);
    if (!item.ok || !isPlainObjectSafe(item.value)) {
      return { ...baseMeta, ok: false, verdict: 'INVALID_INPUT_REJECTED', reason: `breakers[${i}]:invalid-object`, findings: [] };
    }
    const rId = safeGet(item.value, 'breakerId');
    const rRole = safeGet(item.value, 'role');
    const rState = safeGet(item.value, 'breakerState');
    const rDisc = safeGet(item.value, 'disconnectState');
    const rGnd = safeGet(item.value, 'groundSwitchClosed');
    if (!rId.ok || !rRole.ok || !rState.ok || !rDisc.ok || !rGnd.ok) {
      return { ...baseMeta, ok: false, verdict: 'INVALID_INPUT_REJECTED', reason: `breakers[${i}]:missing-or-throwing-fields`, findings: [] };
    }

    const bid = safeString(rId.value);
    const role = safeString(rRole.value);
    const bState = safeString(rState.value);
    const dState = safeString(rDisc.value);
    const gnd = safeBoolean(rGnd.value);
    if (!bid.ok || !role.ok || !bState.ok || !dState.ok || !gnd.ok) {
      return { ...baseMeta, ok: false, verdict: 'INVALID_INPUT_REJECTED', reason: `breakers[${i}]:invalid-field-types`, findings: [] };
    }

    if (!BREAKER_ID_RE.test(bid.value)) {
      verdicts.push('ABSTAIN_INCOMPLETE_TELEMETRY');
      findings.push({ kind: 'incomplete', detail: `invalid-breakerId:${bid.value}` });
    }
    if (!policy.allowedBreakerRoles.has(role.value)) {
      verdicts.push('ABSTAIN_INCOMPLETE_TELEMETRY');
      findings.push({ kind: 'incomplete', detail: `${bid.value}:unknown-role:${role.value}` });
    }
    if (!policy.allowedBreakerStates.has(bState.value)) {
      verdicts.push('ABSTAIN_INCOMPLETE_TELEMETRY');
      findings.push({ kind: 'incomplete', detail: `${bid.value}:unknown-breakerState:${bState.value}` });
    }
    if (!policy.allowedBreakerStates.has(dState.value)) {
      verdicts.push('ABSTAIN_INCOMPLETE_TELEMETRY');
      findings.push({ kind: 'incomplete', detail: `${bid.value}:unknown-disconnectState:${dState.value}` });
    }
    if (role.value === 'UTILITY_TIE') hasUtilityTie = true;

    const row = {
      breakerId: bid.value,
      role: role.value,
      breakerState: bState.value,
      disconnectState: dState.value,
      groundSwitchClosed: gnd.value,
    };

    if (policy.rejectDuplicateConflicts && byId.has(row.breakerId)) {
      const prev = byId.get(row.breakerId);
      if (
        prev.role !== row.role ||
        prev.breakerState !== row.breakerState ||
        prev.disconnectState !== row.disconnectState ||
        prev.groundSwitchClosed !== row.groundSwitchClosed
      ) {
        verdicts.push('ABSTAIN_AMBIGUOUS_TELEMETRY');
        findings.push({ kind: 'ambiguous', detail: `conflicting-duplicate-breaker:${row.breakerId}` });
      }
    } else {
      byId.set(row.breakerId, row);
    }
    parsed.push(row);
  }

  if (breakersLen.length > 0 && !hasUtilityTie) {
    verdicts.push('ABSTAIN_INCOMPLETE_TELEMETRY');
    findings.push({ kind: 'incomplete', detail: 'missing-utility-tie-breaker' });
  }

  const telemetryVerdict = pickHighestPrecedence(verdicts, policy.verdictPrecedence);
  if (telemetryVerdict.startsWith('ABSTAIN_')) {
    return { ...baseMeta, ok: true, caseId: caseId.value, verdict: telemetryVerdict, reason: `fail-closed on ${findings.length} telemetry defect(s)`, findings };
  }

  if (hbAge.value > policy.maxScadaHeartbeatAgeSec || scadaQual.value !== 'GOOD') {
    return {
      ...baseMeta,
      ok: true,
      caseId: caseId.value,
      verdict: 'ABSTAIN_STALE_SCADA_HEARTBEAT',
      reason: `scadaHeartbeatAgeSec=${hbAge.value},quality=${scadaQual.value}`,
      findings: [{ kind: 'stale-scada', detail: `age=${hbAge.value}:quality=${scadaQual.value}` }],
    };
  }

  // Interlock and grounding checks
  for (const b of parsed) {
    if (policy.requireGroundSwitchOpen && b.groundSwitchClosed) {
      verdicts.push('DENY_BREAKER_INTERLOCK_FAULT');
      findings.push({ kind: 'interlock', detail: `${b.breakerId}:ground-switch-closed` });
    }
    if (policy.forbidClosedWithOpenDisconnect && b.breakerState === 'CLOSED' && b.disconnectState === 'OPEN') {
      verdicts.push('DENY_BREAKER_INTERLOCK_FAULT');
      findings.push({ kind: 'interlock', detail: `${b.breakerId}:breaker-closed-with-open-disconnect` });
    }
    if (
      policy.requireTieOpenForOpenTransition &&
      op.value === 'OPEN_TRANSITION_ISLAND' &&
      b.role === 'UTILITY_TIE' &&
      b.breakerState === 'CLOSED'
    ) {
      verdicts.push('DENY_BREAKER_INTERLOCK_FAULT');
      findings.push({ kind: 'interlock', detail: `${b.breakerId}:tie-closed-during-open-transition` });
    }
  }

  // Sync-check relay window (CLOSED_TRANSITION_ISLAND and RESYNC_TO_GRID)
  if (op.value === 'CLOSED_TRANSITION_ISLAND' || op.value === 'RESYNC_TO_GRID') {
    if (
      (policy.requireSyncRelayHealthy && !syncHealthy.value) ||
      phaseDeg.value > policy.maxPhaseAngleDeg ||
      freqSlip.value > policy.maxFreqSlipMhz ||
      voltDelta.value > policy.maxVoltageDeltaPct
    ) {
      verdicts.push('DENY_SYNC_CHECK_WINDOW_VIOLATION');
      findings.push({
        kind: 'sync-window',
        detail: `healthy=${syncHealthy.value}:phase=${phaseDeg.value}:slip=${freqSlip.value}:volt=${voltDelta.value}`,
      });
    }
  }

  // Permit and dual-operator signoff
  if (
    !permitIssued.value ||
    (policy.requireDualOperatorPermit && !dualSign.value) ||
    permitAge.value > policy.maxPermitAgeMinutes
  ) {
    verdicts.push('DENY_ISLAND_PERMIT_INVALID');
    findings.push({ kind: 'permit', detail: `issued=${permitIssued.value}:dual=${dualSign.value}:age=${permitAge.value}` });
  }

  // Islanding spinning reserve check (exact integer math)
  if (op.value === 'OPEN_TRANSITION_ISLAND' || op.value === 'CLOSED_TRANSITION_ISLAND') {
    const effectiveLoad = shedArmed.value ? postShedMw.value : loadMw.value;
    if (effectiveLoad * 100 > capMw.value * (100 - policy.minSpinningReservePct)) {
      verdicts.push('DENY_ISLAND_RESERVE_SHORTFALL');
      findings.push({ kind: 'reserve', detail: `effectiveLoadMw=${effectiveLoad}:capMw=${capMw.value}` });
    }
  }

  const finalVerdict = pickHighestPrecedence(verdicts, policy.verdictPrecedence);
  return {
    ...baseMeta,
    ok: true,
    caseId: caseId.value,
    verdict: finalVerdict,
    reason: findings.length === 0 ? 'switching-order-approved' : `${findings.length} switching violation(s)`,
    findings,
  };
}

export function combineIntegrityAndDecision(receiptCheck, policyDecision) {
  if (!isPlainObjectSafe(receiptCheck) || receiptCheck.ok !== true) {
    return { ok: false, finalVerdict: 'INTEGRITY_REJECTED', receiptCheck, policyDecision: null, disclaimer: RECEIPT_DISCLAIMER };
  }
  return { ok: policyDecision.ok, finalVerdict: policyDecision.verdict, receiptCheck, policyDecision, disclaimer: RECEIPT_DISCLAIMER };
}
