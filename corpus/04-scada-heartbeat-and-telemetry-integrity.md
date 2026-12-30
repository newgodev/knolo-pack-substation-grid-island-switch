# SCADA Heartbeat Freshness and Telemetry Integrity Policy

POLICY_PACK: knolo-pack-substation-grid-island-switch
POLICY_VERSION: 2026.1
RULE_ID: scada-telemetry-integrity
KEYWORDS: substation grid island switch policy rule scada heartbeat stale telemetry incomplete

**Telemetry Completeness, Consistency, and Heartbeat Rules**

- `ALLOWED_OPERATIONS = OPEN_TRANSITION_ISLAND,CLOSED_TRANSITION_ISLAND,RESYNC_TO_GRID`
- `ALLOWED_BREAKER_ROLES = UTILITY_TIE,ISLAND_GEN,FEEDER`
- `MAX_SCADA_HEARTBEAT_AGE_SEC = 15`
- `REJECT_DUPLICATE_BREAKER_CONFLICTS = true`

1. Incomplete telemetry (`ABSTAIN_INCOMPLETE_TELEMETRY`):
   - Empty `breakers` list, unknown `operation`, invalid `breakerId` (must match `CB-[0-9]{3}`), unknown `role`, unknown `breakerState` or `disconnectState`, or absence of any `UTILITY_TIE` breaker entry.
2. Ambiguous telemetry (`ABSTAIN_AMBIGUOUS_TELEMETRY`):
   - Duplicate `breakerId` entries with conflicting `role`, `breakerState`, `disconnectState`, or `groundSwitchClosed`.
3. Stale SCADA heartbeat (`ABSTAIN_STALE_SCADA_HEARTBEAT`):
   - `scadaHeartbeatAgeSec > 15` OR `scadaQualityFlag !== 'GOOD'` MUST fail closed immediately and NEVER approve switching.
