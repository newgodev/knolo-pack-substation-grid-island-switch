# Substation Breaker Interlocking and Grounding Safety Policy

POLICY_PACK: knolo-pack-substation-grid-island-switch
POLICY_VERSION: 2026.1
RULE_ID: breaker-interlock-grounding
KEYWORDS: substation grid island switch policy rule breaker interlock grounding bus

**Scope**

This synthetic electric-grid switching policy governs fictional transmission
substation `SUB-SYNTH-WEST-230KV` (`BUS-A` 230kV utility tie and `BUS-B` 69kV
islanding microgrid bus). All breaker IDs, ratings, telemetry logs, and
switching orders are 100% synthetic Apache-2.0 benchmark data.

**Interlock and Grounding Rules**

- `ALLOWED_BREAKER_STATES = OPEN,CLOSED`
- `REQUIRE_GROUND_SWITCH_OPEN = true`
- `FORBID_BREAKER_CLOSED_WITH_OPEN_DISCONNECT = true`
- `REQUIRE_TIE_OPEN_FOR_OPEN_TRANSITION = true`

1. If any breaker entry has `groundSwitchClosed === true`, switching MUST fail closed with `DENY_BREAKER_INTERLOCK_FAULT`.
2. If any breaker entry has `breakerState === 'CLOSED'` while `disconnectState === 'OPEN'`, switching MUST fail closed with `DENY_BREAKER_INTERLOCK_FAULT`.
3. For `operation === 'OPEN_TRANSITION_ISLAND'` (break-before-make), every `UTILITY_TIE` breaker MUST already be `OPEN`; if any `UTILITY_TIE` breaker is `CLOSED`, switching MUST fail closed with `DENY_BREAKER_INTERLOCK_FAULT`.
