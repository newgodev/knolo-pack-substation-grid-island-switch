# Islanding Transfer Permit and Spinning Reserve Policy

POLICY_PACK: knolo-pack-substation-grid-island-switch
POLICY_VERSION: 2026.1
RULE_ID: islanding-permit-load-shed
KEYWORDS: substation grid island switch policy rule permit dual operator reserve load shed

**Transfer Permit and Reserve Controls**

- `REQUIRE_DUAL_OPERATOR_PERMIT = true`
- `MAX_PERMIT_AGE_MINUTES = 60`
- `MIN_SPINNING_RESERVE_PCT = 15`

1. Every switching order MUST carry `permitIssued === true`, `dualOperatorSignoff === true`, and `permitAgeMinutes <= 60`; otherwise fail closed with `DENY_ISLAND_PERMIT_INVALID`.
2. During islanding operations (`OPEN_TRANSITION_ISLAND` or `CLOSED_TRANSITION_ISLAND`), effective island load MUST preserve at least `15%` spinning reserve (`effectiveLoadMw * 100 <= islandCapacityMw * (100 - 15)`), where `effectiveLoadMw` is `postShedLoadMw` when `autoLoadShedArmed === true` and `islandLoadMw` otherwise; insufficient reserve triggers `DENY_ISLAND_RESERVE_SHORTFALL`.
