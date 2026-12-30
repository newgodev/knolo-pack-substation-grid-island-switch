// Independent electric substation islanding switching oracle for
// knolo-pack-substation-grid-island-switch. Shares zero code with src/checker.mjs.
// Apache-2.0.
import assert from 'node:assert/strict';

export function oracleVerdict(s) {
  if (s.scadaHeartbeatAgeSec > 15 || s.scadaQualityFlag !== 'GOOD') {
    return 'ABSTAIN_STALE_SCADA_HEARTBEAT';
  }
  const tie = s.breakers[0];
  const interlockFail =
    tie.groundSwitchClosed ||
    (tie.breakerState === 'CLOSED' && tie.disconnectState === 'OPEN') ||
    (s.operation === 'OPEN_TRANSITION_ISLAND' && tie.breakerState === 'CLOSED');
  if (interlockFail) return 'DENY_BREAKER_INTERLOCK_FAULT';

  const needsSync = s.operation === 'CLOSED_TRANSITION_ISLAND' || s.operation === 'RESYNC_TO_GRID';
  const syncFail =
    needsSync &&
    (!s.syncRelayHealthy || s.phaseAngleDeg > 10 || s.freqSlipMhz > 50 || s.voltageDeltaPct > 5);
  if (syncFail) return 'DENY_SYNC_CHECK_WINDOW_VIOLATION';

  const permitFail = !s.permitIssued || !s.dualOperatorSignoff || s.permitAgeMinutes > 60;
  if (permitFail) return 'DENY_ISLAND_PERMIT_INVALID';

  const isIslanding = s.operation === 'OPEN_TRANSITION_ISLAND' || s.operation === 'CLOSED_TRANSITION_ISLAND';
  const effLoad = s.autoLoadShedArmed ? s.postShedLoadMw : s.islandLoadMw;
  if (isIslanding && effLoad * 100 > s.islandCapacityMw * 85) {
    return 'DENY_ISLAND_RESERVE_SHORTFALL';
  }
  return 'APPROVE_ISLAND_SWITCH';
}

export function runExhaustiveOracle(assembledPolicy, evaluateFn) {
  let checked = 0;
  let mismatches = 0;

  const ops = ['OPEN_TRANSITION_ISLAND', 'CLOSED_TRANSITION_ISLAND', 'RESYNC_TO_GRID'];
  const gnds = [false, true];
  const tieStates = ['OPEN', 'CLOSED'];
  const syncHealth = [false, true];
  const phases = [8, 12];
  const slips = [40, 60];
  const volts = [4, 6];
  const dualSigns = [false, true];
  const permitAges = [60, 61];
  const loads = [80, 90];
  const hbAges = [15, 16];

  // 3 * 2^10 = 3,072 exhaustive discrete states
  for (const operation of ops) {
    for (const groundSwitchClosed of gnds) {
      for (const tieState of tieStates) {
        for (const syncRelayHealthy of syncHealth) {
          for (const phaseAngleDeg of phases) {
            for (const freqSlipMhz of slips) {
              for (const voltageDeltaPct of volts) {
                for (const dualOperatorSignoff of dualSigns) {
                  for (const permitAgeMinutes of permitAges) {
                    for (const islandLoadMw of loads) {
                      for (const scadaHeartbeatAgeSec of hbAges) {
                        const tc = {
                          caseId: `sub-o-${checked}`,
                          substationId: 'SUB-SYNTH-WEST-230KV',
                          operation,
                          scadaHeartbeatAgeSec,
                          scadaQualityFlag: 'GOOD',
                          syncRelayHealthy,
                          phaseAngleDeg,
                          freqSlipMhz,
                          voltageDeltaPct,
                          permitIssued: true,
                          dualOperatorSignoff,
                          permitAgeMinutes,
                          islandCapacityMw: 100,
                          islandLoadMw,
                          autoLoadShedArmed: false,
                          postShedLoadMw: islandLoadMw,
                          breakers: [
                            {
                              breakerId: 'CB-101',
                              role: 'UTILITY_TIE',
                              breakerState: tieState,
                              disconnectState: 'CLOSED',
                              groundSwitchClosed,
                            },
                          ],
                        };
                        const expected = oracleVerdict(tc);
                        const actual = evaluateFn(assembledPolicy, tc).verdict;
                        if (actual !== expected) mismatches += 1;
                        checked += 1;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  assert.equal(mismatches, 0, `Oracle found ${mismatches} mismatch(es) across ${checked} states`);
  return { statesChecked: checked, mismatches };
}
