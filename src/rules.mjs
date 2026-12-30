// Deterministic corpus rule parser and query constants for
// knolo-pack-substation-grid-island-switch.
// Apache-2.0.
import { createHash } from 'node:crypto';
import { safeIsArray } from './safe-input.mjs';

export const PACK_SLUG = 'substation-grid-island-switch';
export const RECEIPT_DISCLAIMER = 'A receipt is an integrity check; it does not prove an external claim is true.';
export const CANONICAL_QUERY = 'substation grid island switch policy rule';
export const PARTIAL_QUERY = 'substation grid island switch policy rule';
export const REQUIRED_RULE_IDS = [
  'breaker-interlock-grounding',
  'islanding-permit-load-shed',
  'scada-telemetry-integrity',
  'switching-boundary',
  'sync-check-relay-window',
];

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function parseKv(text, key) {
  const re = new RegExp('`' + key + '\\s*=\\s*([^`\\r\\n]+)`');
  const m = text.match(re);
  return m ? m[1].trim() : null;
}

function parseCsvSet(raw) {
  return new Set((raw || '').split(',').map((s) => s.trim()).filter(Boolean));
}

export function parseRuleChunk(text) {
  if (typeof text !== 'string') throw new Error('Chunk content must be a string');
  const idMatch = text.match(/^RULE_ID:\s*([a-z0-9-]+)\s*$/m);
  const packMatch = text.match(/^POLICY_PACK:\s*([a-z0-9-]+)\s*$/m);
  const verMatch = text.match(/^POLICY_VERSION:\s*([0-9.]+)\s*$/m);
  if (!idMatch || !packMatch || !verMatch) throw new Error('Malformed corpus chunk header');
  const ruleId = idMatch[1];
  const policyPack = packMatch[1];
  const policyVersion = verMatch[1];
  const params = {};

  if (ruleId === 'breaker-interlock-grounding') {
    params.allowedBreakerStates = parseCsvSet(parseKv(text, 'ALLOWED_BREAKER_STATES'));
    params.requireGroundSwitchOpen = parseKv(text, 'REQUIRE_GROUND_SWITCH_OPEN') === 'true';
    params.forbidClosedWithOpenDisconnect = parseKv(text, 'FORBID_BREAKER_CLOSED_WITH_OPEN_DISCONNECT') === 'true';
    params.requireTieOpenForOpenTransition = parseKv(text, 'REQUIRE_TIE_OPEN_FOR_OPEN_TRANSITION') === 'true';
  } else if (ruleId === 'sync-check-relay-window') {
    params.maxPhaseAngleDeg = Number(parseKv(text, 'MAX_PHASE_ANGLE_DEG'));
    params.maxFreqSlipMhz = Number(parseKv(text, 'MAX_FREQ_SLIP_MHZ'));
    params.maxVoltageDeltaPct = Number(parseKv(text, 'MAX_VOLTAGE_DELTA_PCT'));
    params.requireSyncRelayHealthy = parseKv(text, 'REQUIRE_SYNC_RELAY_HEALTHY') === 'true';
  } else if (ruleId === 'islanding-permit-load-shed') {
    params.requireDualOperatorPermit = parseKv(text, 'REQUIRE_DUAL_OPERATOR_PERMIT') === 'true';
    params.maxPermitAgeMinutes = Number(parseKv(text, 'MAX_PERMIT_AGE_MINUTES'));
    params.minSpinningReservePct = Number(parseKv(text, 'MIN_SPINNING_RESERVE_PCT'));
  } else if (ruleId === 'scada-telemetry-integrity') {
    params.allowedOperations = parseCsvSet(parseKv(text, 'ALLOWED_OPERATIONS'));
    params.allowedBreakerRoles = parseCsvSet(parseKv(text, 'ALLOWED_BREAKER_ROLES'));
    params.maxScadaHeartbeatAgeSec = Number(parseKv(text, 'MAX_SCADA_HEARTBEAT_AGE_SEC'));
    params.rejectDuplicateConflicts = parseKv(text, 'REJECT_DUPLICATE_BREAKER_CONFLICTS') === 'true';
  } else if (ruleId === 'switching-boundary') {
    params.verdictPrecedence = (parseKv(text, 'VERDICT_PRECEDENCE') || '').split(',').map((s) => s.trim()).filter(Boolean);
    params.requiredRuleCount = Number(parseKv(text, 'REQUIRED_RULE_COUNT'));
  }
  return { ruleId, policyPack, policyVersion, params };
}

export function assemblePolicyFromChunks(chunkTexts) {
  if (!safeIsArray(chunkTexts)) {
    return { complete: false, retrievedRuleIds: [], missingRuleIds: [...REQUIRED_RULE_IDS], policy: null };
  }
  const byId = new Map();
  for (const text of chunkTexts) {
    const parsed = parseRuleChunk(text);
    byId.set(parsed.ruleId, parsed);
  }
  const retrievedRuleIds = [...byId.keys()].sort();
  const missingRuleIds = REQUIRED_RULE_IDS.filter((id) => !byId.has(id));
  if (missingRuleIds.length > 0) return { complete: false, retrievedRuleIds, missingRuleIds, policy: null };

  return {
    complete: true,
    retrievedRuleIds,
    missingRuleIds: [],
    policy: {
      policyPack: byId.get('breaker-interlock-grounding').policyPack,
      policyVersion: byId.get('breaker-interlock-grounding').policyVersion,
      ...byId.get('breaker-interlock-grounding').params,
      ...byId.get('sync-check-relay-window').params,
      ...byId.get('islanding-permit-load-shed').params,
      ...byId.get('scada-telemetry-integrity').params,
      verdictPrecedence: byId.get('switching-boundary').params.verdictPrecedence,
    },
  };
}
