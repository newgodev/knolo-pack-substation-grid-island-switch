# Substation Sync-Check Relay Window Policy

POLICY_PACK: knolo-pack-substation-grid-island-switch
POLICY_VERSION: 2026.1
RULE_ID: sync-check-relay-window
KEYWORDS: substation grid island switch policy rule sync check relay phase frequency voltage

**Sync-Check Relay Limits (IEEE-Style Synthetic Window)**

- `MAX_PHASE_ANGLE_DEG = 10`
- `MAX_FREQ_SLIP_MHZ = 50`
- `MAX_VOLTAGE_DELTA_PCT = 5`
- `REQUIRE_SYNC_RELAY_HEALTHY = true`

1. For `operation === 'CLOSED_TRANSITION_ISLAND'` or `operation === 'RESYNC_TO_GRID'`, the 25-device sync-check relay MUST be healthy (`syncRelayHealthy === true`), `phaseAngleDeg <= 10`, `freqSlipMhz <= 50`, and `voltageDeltaPct <= 5`.
2. Any violation during a closed-transition or grid-resync switching order MUST fail closed with `DENY_SYNC_CHECK_WINDOW_VIOLATION`.
3. For `operation === 'OPEN_TRANSITION_ISLAND'` with all utility-tie breakers open, the parallel sync-check window is not applicable.
