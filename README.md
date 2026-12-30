# Knolo Electric Grid Substation Breaker Interlock & Islanding Switch Pack

`knolo-pack-substation-grid-island-switch` is a standalone, offline-reproducible **Apache-2.0** Knolo Knowledge Image showcase pack (References `HiveForensics-AI/knolo-core#294`, Lane 3).

Synthetic electric grid substation breaker interlocking, islanding transfer permit, sync-check relay window, and stale SCADA heartbeat fail-closed Knowledge Image pack with separated receipt integrity verification, independent 3,072-state specification oracle, and explicit incomplete/truncated/ambiguous telemetry fail-closed negative cases.

> **Integrity vs. Claim Notice:** A receipt is an integrity check; it does not prove an external claim is true.

## Key Properties

- Separates Layer 1 (`knolo receipt verify` / `cite` + pinned `.knolo` V5 Knowledge Image SHA-256 & `stateRoot`) from Layer 2 (offline substation switching & interlocking checker).
- Includes a completely independent specification oracle (`src/oracle.mjs`, zero shared code with `src/checker.mjs`) exhaustively cross-checking **3,072 discrete substation switching states** with **0 mismatches**.
- Enforces grounding/disconnect interlocks, closed-transition/resync 25-relay sync-check windows, dual-operator transfer permits, 15% spinning reserve margins, stale SCADA heartbeat fail-closed (`negative-stale-scada-heartbeat`), truncated telemetry logs (`negative-incomplete-truncated-telemetry-log`), and conflicting duplicate breaker records (`negative-ambiguous-duplicate-breaker-state`).
- Captures a **separate Knolo receipt per search** (`proof/full-policy.receipt.json` vs `proof/partial-policy.receipt.json`) proving that a valid partial receipt (`limit: 2`) still abstains (`ABSTAIN_INCOMPLETE_POLICY`).
- **100% Pure ASCII** and **zero `Object.prototype` mutation** (verified under `Object.freeze(Object.prototype)` and Real-Node-20 `DOMException` simulation).
- **Zero network / zero live LLM dependency**: builds, mounts via `@knolo/mcp@0.2.7` stdio, exports redacted receipts via `@knolo/cli@6.2.14`, verifies, cites, and runs all offline checker + oracle tests cleanly on Node 20 and Node 22.
- **Zero secrets and zero private scopes**: built with `@knolo/box@0.1.4` (`files` scope only, `--license Apache-2.0`, `findings: []`, `overrides: []`, never passing `--allow-private`) and validated with `@knolo/core@6.2.8` `checkKnowledgePublishV5`.

## Pinned Knowledge Image (`Apache-2.0`)

| Property | Value |
| --- | --- |
| Repository | `https://github.com/newgodev/knolo-pack-substation-grid-island-switch` |
| License | `Apache-2.0` |
| Image Path | `proof/substation-grid-island-switch.knolo` |
| Format | Knolo V5 Knowledge Image (`.v5` / `.knolo`) |
| `byteSha256` | `433d266965a26513e698d3ef024990c18a585fc435c10cd6a2b1019e564cb1aa` |
| `stateRoot` | `sha256-58b7920c5717811e6477a7c2e324c7134d5843c0ffffd7034764bd8bab82201c` |
| Size / Chunks | `10789` bytes / `5` atomic chunks (`scopes: ["files"]`) |
| Independent Oracle | `3072` discrete states cross-checked, `0` mismatches |
| Pinned Tooling | `@knolo/cli@6.2.14`, `@knolo/box@0.1.4`, `@knolo/core@6.2.8`, `@knolo/mcp@0.2.7` |
| Publish Audit | `findings: []`, `overrides: []`, `allowPrivateUsed: false` |

## Synthetic Corpus (`corpus/`)

All substation IDs, breaker states, sync-check telemetry, and switching orders in this repository are 100% synthetic benchmark data created for this Apache-2.0 pack.

| File | `RULE_ID` | Summary |
| --- | --- | --- |
| `corpus/01-breaker-interlock-and-grounding.md` | `breaker-interlock-grounding` | Ground switch open requirement, closed-breaker/open-disconnect fault block, and utility-tie open check for open-transition islanding. |
| `corpus/02-sync-check-relay-window.md` | `sync-check-relay-window` | Sync-check relay health, phase angle <= 10 deg, frequency slip <= 50 mHz, and voltage delta <= 5% for closed-transition & resync orders. |
| `corpus/03-islanding-permit-and-load-shed.md` | `islanding-permit-load-shed` | Dual-operator permit signoff, 60-minute permit freshness ceiling, and >= 15% island spinning reserve (exact integer math). |
| `corpus/04-scada-heartbeat-and-telemetry-integrity.md` | `scada-telemetry-integrity` | Fail-closed abstention on stale SCADA heartbeats (> 15s or non-GOOD quality), truncated/missing tie telemetry, and conflicting duplicate breaker rows. |
| `corpus/05-switching-precedence-and-receipt-boundary.md` | `switching-boundary` | Deterministic verdict precedence and Layer 1 receipt integrity vs Layer 2 switching approval boundary. |

## Architecture: Layer 1 (Receipt Integrity) vs. Layer 2 (Offline Policy Checker & Oracle)

1. **Layer 1 (`src/knolo-harness.mjs`):** Verifies the `.knolo` image's pinned `byteSha256` and `stateRoot`, executes `knolo receipt verify` and `knolo receipt cite` via `@knolo/cli@6.2.14`, and decodes cited chunks using fatal UTF-8 validation. Any tampered image byte, tampered receipt digest, or mismatched pin fails closed (`INTEGRITY_REJECTED`).
2. **Layer 2 (`src/checker.mjs`, `src/oracle.mjs`, `src/safe-input.mjs`):** Independently parses cited rules (`src/rules.mjs`), evaluates synthetic switching cases deterministically, and exhaustively cross-checks `3072` discrete states against a zero-shared-code specification oracle (`src/oracle.mjs`). All untrusted inputs pass defensive `try/catch` guards rejecting `-0`, `NaN`, `Infinity`, revoked `Proxy`, prototype-stripped `DOMException` (`null` and `Object.prototype`), `WeakRef`, `FinalizationRegistry`, `Symbol.toStringTag`, throwing getters/`.length` Proxies, sparse arrays, and `__proto__` keys with zero `Object.prototype` mutation.
3. **Partial-Retrieval Proof:** Querying with `limit: 2` (`proof/partial-policy.receipt.json`, distinct `receiptId`) yields a cryptographically valid Knolo receipt (`verify.ok === true`), yet Layer 2 returns **`ABSTAIN_INCOMPLETE_POLICY`** because required rules `islanding-permit-load-shed, scada-telemetry-integrity, sync-check-relay-window` were omitted. A receipt is an integrity check; it does not prove an external claim is true.

## Quickstart & Offline Verification

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run demo
npm test
npm run verify
```

To rebuild the `.knolo` image and proof artifacts from scratch:

```sh
npm run build
npm run verify
```

## Recorded `knolo receipt verify` and `knolo receipt cite` Output (`@knolo/cli@6.2.14`)

```sh
node node_modules/@knolo/cli/bin/knolo.mjs receipt verify proof/full-policy.receipt.json --pack proof/substation-grid-island-switch.knolo
```

```json
{
  "ok": true,
  "version": "knolo-receipt-bundle-v1",
  "type": "openclaw-knolo-query-v1",
  "receiptId": "qr_26844c795fc74d238168aba4",
  "byteSha256": "433d266965a26513e698d3ef024990c18a585fc435c10cd6a2b1019e564cb1aa",
  "stateRoot": "sha256-58b7920c5717811e6477a7c2e324c7134d5843c0ffffd7034764bd8bab82201c",
  "principal": "box:reader",
  "redactedCaller": true,
  "integrity": "record-and-replay",
  "decision": "allow"
}
```

```sh
node node_modules/@knolo/cli/bin/knolo.mjs receipt cite proof/full-policy.receipt.json --pack proof/substation-grid-island-switch.knolo
```

```json
{
  "version": "knolo-verified-answer-v1",
  "bundleSha256": "sha256-3fc341af99c63b978a282e94fe60c192da337f6f22a22532e83c0f12e744f38a",
  "pack": {
    "byteSha256": "433d266965a26513e698d3ef024990c18a585fc435c10cd6a2b1019e564cb1aa",
    "stateRoot": "sha256-58b7920c5717811e6477a7c2e324c7134d5843c0ffffd7034764bd8bab82201c"
  }
}
```

## Synthetic Case Evaluation Summary (Layer 2 Offline Checker)

| Case ID | Expected Verdict | Actual Verdict | Layer 1 Receipt OK | Findings |
| --- | --- | --- | --- | ---: |
| `approved-closed-transition-island` | `APPROVE_ISLAND_SWITCH` | `APPROVE_ISLAND_SWITCH` | `True` | 0 |
| `deny-grounded-bus-interlock-fault` | `DENY_BREAKER_INTERLOCK_FAULT` | `DENY_BREAKER_INTERLOCK_FAULT` | `True` | 1 |
| `deny-island-spinning-reserve-shortfall` | `DENY_ISLAND_RESERVE_SHORTFALL` | `DENY_ISLAND_RESERVE_SHORTFALL` | `True` | 1 |
| `deny-missing-dual-operator-permit` | `DENY_ISLAND_PERMIT_INVALID` | `DENY_ISLAND_PERMIT_INVALID` | `True` | 1 |
| `deny-sync-relay-phase-angle-exceeded` | `DENY_SYNC_CHECK_WINDOW_VIOLATION` | `DENY_SYNC_CHECK_WINDOW_VIOLATION` | `True` | 1 |
| `negative-ambiguous-duplicate-breaker-state` | `ABSTAIN_AMBIGUOUS_TELEMETRY` | `ABSTAIN_AMBIGUOUS_TELEMETRY` | `True` | 1 |
| `negative-incomplete-truncated-telemetry-log` | `ABSTAIN_INCOMPLETE_TELEMETRY` | `ABSTAIN_INCOMPLETE_TELEMETRY` | `True` | 1 |
| `negative-stale-scada-heartbeat` | `ABSTAIN_STALE_SCADA_HEARTBEAT` | `ABSTAIN_STALE_SCADA_HEARTBEAT` | `True` | 1 |

## License, Entrant & AI Disclosure

- **License:** Apache License 2.0 (see [`LICENSE`](LICENSE)).
- **Entrant & Disclosure:** Human entrant `@newgodev` confirms authorship/right to contribute all original synthetic corpus documents, code, and Knowledge Image artifacts in this repository under Apache-2.0 and stands behind this submission. Disclosed AI coding and verification assistance was used during development and testing; all Knowledge Image builds, receipt verifications, citations, tamper checks, oracle sweeps, and offline checker runs were executed and verified locally.
- **Boundary Statement:** A receipt is an integrity check; it does not prove an external claim is true.
