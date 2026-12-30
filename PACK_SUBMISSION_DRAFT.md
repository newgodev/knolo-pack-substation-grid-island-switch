## Lane 3 Showcase Pack Submission: `knolo-pack-substation-grid-island-switch` (Apache-2.0, Part of #294)

- **Repository:** https://github.com/newgodev/knolo-pack-substation-grid-island-switch
- **License:** Apache-2.0 (`LICENSE` included; `knolo-box export --license Apache-2.0`, `findings: []`, `overrides: []`, `scopes: ["files"]`, never `--allow-private`)
- **Pinned Knowledge Image:** `proof/substation-grid-island-switch.knolo` (`10789` bytes, `5` chunks, Knolo V5 `.v5`/`.knolo`, byte-identical deterministic rebuild verified)
- **Pinned `byteSha256`:** `433d266965a26513e698d3ef024990c18a585fc435c10cd6a2b1019e564cb1aa`
- **Pinned `stateRoot`:** `sha256-58b7920c5717811e6477a7c2e324c7134d5843c0ffffd7034764bd8bab82201c`
- **Independent Specification Oracle:** `3072` discrete switching states cross-checked (`0` mismatches)
- **Separate Receipts per Search:** `proof/full-policy.receipt.json` (`qr_26844c795fc74d238168aba4`) and `proof/partial-policy.receipt.json` (`qr_67812eb152684fd980a943bb`)
- **Pinned Packages:** `@knolo/cli@6.2.14`, `@knolo/box@0.1.4`, `@knolo/core@6.2.8`, `@knolo/mcp@0.2.7`
- **CI Workflow:** `.github/workflows/ci.yml` (Node 20 & Node 22 matrix running `npm ci --ignore-scripts --no-audit --no-fund`, `npm run demo`, `npm test`, and `npm run verify`; live GitHub Actions run URL to be added upon publication)

### What This Pack Demonstrates

Synthetic electric grid substation breaker interlocking, islanding transfer permit, sync-check relay window, and stale SCADA heartbeat fail-closed Knowledge Image pack with separated receipt integrity verification, independent 3,072-state specification oracle, and explicit incomplete/truncated/ambiguous telemetry fail-closed negative cases.

- Separates Layer 1 (`knolo receipt verify` / `cite` + pinned `.knolo` SHA-256 & `stateRoot`) from Layer 2 (offline substation switching checker).
- Includes a completely independent specification oracle (`src/oracle.mjs`, zero shared code with `src/checker.mjs`) exhaustively cross-checking **3,072 discrete switching states** with **0 mismatches**.
- Verifies fail-closed abstention on stale SCADA heartbeats (`negative-stale-scada-heartbeat`), truncated telemetry missing the utility-tie breaker (`negative-incomplete-truncated-telemetry-log`), conflicting duplicate breaker state (`negative-ambiguous-duplicate-breaker-state`), valid partial-receipt (`limit: 2`) -> `ABSTAIN_INCOMPLETE_POLICY`, tampered receipts/packs (`INTEGRITY_REJECTED`), and full adversarial input guards (incl. stripped `DOMException` on `null` & `Object.prototype` and `Object.freeze(Object.prototype)`).

> **Receipt vs. Claim Boundary:** A receipt is an integrity check; it does not prove an external claim is true.

### Local `knolo receipt verify` Output (`@knolo/cli@6.2.14`)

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

### Local `knolo receipt cite` Output (`@knolo/cli@6.2.14`)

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

### Offline Checker, Independent Oracle & Negative Test Results

- `npm test` (`node --test test.mjs`): **6/6 tests pass (0 fail, 0 skipped)** on Node 22, `Object.freeze(Object.prototype)`, and Real-Node-20 `DOMException` simulation.
- `npm run verify`: `pureAscii: true`, `findingsCount: 0`, `byteIdenticalRebuild: true`, `tamperedReceiptRejected: true`, `tamperedPackRejected: true`, `casesVerified: 8`, `oracleStatesChecked: 3072`.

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

### Entrant, License & AI Disclosure

I (`@newgodev`) am the human entrant, confirm the right to contribute all original synthetic corpus documents, code, and Knowledge Image artifacts under **Apache-2.0**, and stand behind this submission (References #294). Disclosed AI coding and verification assistance was used during development and testing; all builds, `knolo receipt verify`, `knolo receipt cite`, tamper checks, oracle sweeps, and offline tests were run and verified locally. A receipt is an integrity check; it does not prove an external claim is true.
