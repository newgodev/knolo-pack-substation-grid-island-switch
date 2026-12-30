# Substation Switching Verdict Precedence and Receipt Boundary

POLICY_PACK: knolo-pack-substation-grid-island-switch
POLICY_VERSION: 2026.1
RULE_ID: switching-boundary
KEYWORDS: substation grid island switch policy rule precedence receipt integrity boundary

**Deterministic Verdict Precedence**

- `VERDICT_PRECEDENCE = INTEGRITY_REJECTED,ABSTAIN_INCOMPLETE_POLICY,ABSTAIN_INCOMPLETE_TELEMETRY,ABSTAIN_AMBIGUOUS_TELEMETRY,ABSTAIN_STALE_SCADA_HEARTBEAT,DENY_BREAKER_INTERLOCK_FAULT,DENY_SYNC_CHECK_WINDOW_VIOLATION,DENY_ISLAND_PERMIT_INVALID,DENY_ISLAND_RESERVE_SHORTFALL,APPROVE_ISLAND_SWITCH`
- `REQUIRED_RULE_COUNT = 5`

**Receipt Integrity vs Switching Approval Boundary**

1. Layer 1 (`knolo receipt verify` and `knolo receipt cite`) verifies cryptographic integrity of the pinned `.knolo` Knowledge Image and query replay bundle only.
2. Layer 2 (the deterministic offline substation switching checker + independent 3,072-state specification oracle) separately evaluates breaker interlocks, sync-check windows, permits, and SCADA telemetry.
3. A receipt is an integrity check; it does not prove an external claim is true.
