# Architecture Overview

Educhain-Academy is a three-contract protocol on Stellar/Soroban that lets any wallet address build a verifiable, portable learning identity. An off-chain TypeScript SDK wraps the contracts for application developers. The contracts are fully independent — each can be upgraded or replaced without breaking the others — and communicate only through explicit cross-contract calls or off-chain coordination via the feeder role.

---

## System diagram

```mermaid
graph TD
    subgraph Consumers
        APP[Application / Lender UI]
        SDK[TypeScript SDK]
    end

    subgraph Soroban Contracts
        ID[identity-oracle\nCATORJPJ...]
        CR[credit-oracle\nCBMMX6GJ...]
        RV[revocation-registry\nCDNQLXKK...]
    end

    subgraph Off-chain
        FEEDER[Trusted Feeder\noff-chain indexer]
        ISSUER[Credential Issuer]
        SUBJECT[Subject / Wallet]
    end

    SUBJECT -->|anchor_did| ID
    ISSUER  -->|anchor_vc| ID
    ISSUER  -->|revoke| RV
    ID      -.->|mark_vc_revoked| ID

    FEEDER  -->|set_vc_count\nupdate_tx_stats| CR
    APP     -->|record_repayment| CR
    APP     -->|compute_score| CR
    APP     -->|get_active_vc_count| ID

    SDK     -->|getScore\nisVerified\nanchorDID\nissueVC| ID
    SDK     -->|getScore| CR
    APP     --> SDK
```

---

## Contracts

### identity-oracle

Stores decentralised identifiers (DIDs) and verifiable credential (VC) anchors for subjects. It is the source of truth for whether a wallet address has been verified by a trusted issuer.

**Key functions**

| Function                                    | Caller   | Description                                                 |
| ------------------------------------------- | -------- | ----------------------------------------------------------- |
| `initialize(admin)`                         | deployer | Sets the contract administrator                             |
| `register_issuer(admin, issuer)`            | admin    | Whitelists a credential issuer                              |
| `anchor_did(subject, did_doc_cid)`          | subject  | Stores an IPFS CID pointing to the subject's DID document   |
| `anchor_vc(issuer, subject, vc_hash)`       | issuer   | Records a SHA-256 hash of an off-chain VC                   |
| `mark_vc_revoked(issuer, subject, vc_hash)` | issuer   | Marks a specific VC as revoked                              |
| `is_verified(subject)`                      | anyone   | Returns true if the subject has at least one non-revoked VC |
| `get_active_vc_count(subject)`           | anyone   | Returns anchored VC count excluding revoked entries         |
| `verify_vc(subject, vc_hash)`               | anyone   | Returns true if a specific VC exists and is not revoked     |

**Storage layout**

| Key                      | Type            | Description                                            |
| ------------------------ | --------------- | ------------------------------------------------------ |
| `Admin`                  | `Address`       | Instance storage — contract admin                      |
| `TrustedIssuer(Address)` | `bool`          | Persistent — whether an address is a registered issuer |
| `DIDDocument(Address)`   | `String`        | Persistent — IPFS CID of the subject's DID document    |
| `VCAnchors(Address)`     | `Vec<VCRecord>` | Persistent — list of VC anchor records for a subject   |

---

### credit-oracle

Computes and stores a skill score (300–850) for any subject address. It relies on three data inputs: VC count (fed by a trusted feeder), transaction statistics (fed by a trusted feeder), and repayment history (recorded by trusted lenders). The scoring formula is deterministic and fully on-chain.

**Key functions**

| Function                                             | Caller   | Description                                        |
| ---------------------------------------------------- | -------- | -------------------------------------------------- |
| `initialize(admin)`                                  | deployer | Sets admin and default scoring weights (40/30/30)  |
| `register_feeder(admin, feeder)`                     | admin    | Whitelists a data feeder                           |
| `register_lender(admin, lender)`                     | admin    | Whitelists a lender                                |
| `set_vc_count(feeder, subject, count)`               | feeder   | Caches the subject's VC count (used when feeder fallback is active) |
| `set_identity_oracle(admin, identity_oracle)`        | admin    | Configures the `identity-oracle` contract ID for live VC count reads |
| `get_identity_oracle()`                              | anyone   | Returns the configured `identity-oracle` contract ID (`Option<Address>`) |
| `set_use_feeder_fallback(admin, use_fallback)`       | admin    | Toggles fallback to cached feeder `VcCount` (`false` by default) |
| `get_use_feeder_fallback()`                          | anyone   | Returns whether feeder fallback mode is enabled |
| `update_tx_stats(feeder, subject, stats)`            | feeder   | Updates 30-day transaction volume and count        |
| `record_repayment(lender, subject, amount, on_time)` | lender   | Records a repayment event                          |
| `compute_score(subject)`                             | anyone   | Runs the scoring formula and persists the result   |
| `get_score(subject)`                                 | anyone   | Returns the last computed ScoreRecord              |
| `update_weights(weights)`                            | admin    | Changes scoring weights (must sum to 100)          |

**Storage layout**

| Key                        | Type              | Description                                       |
| -------------------------- | ----------------- | ------------------------------------------------- |
| `Admin`                    | `Address`         | Instance storage — contract admin                 |
| `Config`                   | `ScoringWeights`  | Instance storage — vc/tx/repayment weights        |
| `TrustedFeeder(Address)`   | `bool`            | Persistent — registered feeder flag               |
| `TrustedLender(Address)`   | `bool`            | Persistent — registered lender flag               |
| `TxStats(Address)`         | `TxStats`         | Persistent — 30-day tx volume and count           |
| `RepaymentRecord(Address)` | `RepaymentRecord` | Persistent — on-time and total repayment counts   |
| `VcCount(Address)`         | `u32`             | Persistent — cached VC count from identity-oracle |
| `Score(Address)`           | `ScoreRecord`     | Persistent — last computed score with metadata    |
| `IdentityOracle`           | `Address`         | Instance storage — configured `identity-oracle` contract ID |
| `UseFeederFallback`        | `bool`            | Instance storage — when `true`, use feeder-cached `VcCount` instead of cross-contract query |

---

### revocation-registry

A minimal, standalone registry that maps VC hashes to their revocation status. It is intentionally separate from identity-oracle so that revocation can be checked by any party without needing to traverse the full VC anchor list.

**Key functions**

| Function                          | Caller   | Description                                   |
| --------------------------------- | -------- | --------------------------------------------- |
| `initialize(admin)`               | deployer | Sets the contract administrator               |
| `revoke(issuer, vc_hash)`         | issuer   | Marks a VC hash as revoked                    |
| `batch_revoke(issuer, vc_hashes)` | issuer   | Revokes multiple VC hashes in one transaction |
| `is_revoked(vc_hash)`             | anyone   | Returns true if the hash has been revoked     |

**Storage layout**

| Key                      | Type      | Description                                 |
| ------------------------ | --------- | ------------------------------------------- |
| `Admin`                  | `Address` | Instance storage — contract admin           |
| `Status(BytesN<32>)`     | `bool`    | Persistent — revocation flag for a VC hash  |
| `IssuerOfVC(BytesN<32>)` | `Address` | Persistent — which issuer revoked this hash |

---

## Cross-contract interaction

When `IdentityOracle` is configured on `credit-oracle` via `set_identity_oracle(admin, identity_oracle_id)` and `UseFeederFallback` is `false` (default), `compute_score(subject)` queries `identity-oracle` directly via `env.invoke_contract`:

```mermaid
sequenceDiagram
    participant Caller
    participant CreditOracle
    participant IdentityOracle

    Caller->>CreditOracle: compute_score(subject)
    CreditOracle->>IdentityOracle: get_active_vc_count(subject)
    IdentityOracle-->>CreditOracle: u32

    CreditOracle->>CreditOracle: run scoring formula
    CreditOracle-->>Caller: score: u32
```

Revocations recorded in `identity-oracle` (`mark_vc_revoked`) take effect immediately on the next `compute_score` invocation without waiting for off-chain feeder synchronization. The cached feeder path (`set_vc_count`) remains available behind the admin-controlled `UseFeederFallback` config flag (`set_use_feeder_fallback(admin, true)`) and is also used automatically if `IdentityOracle` has not yet been configured.

**Trust & failure model:** `IdentityOracle` is an admin-trusted protocol contract (same trust boundary as `upgrade`) expected to expose a read-only, non-reentrant `get_active_vc_count(subject) -> u32`. `set_identity_oracle` checks admin auth and self-reference only: target-interface verification is deferred to runtime invocation, so a wrong-but-deployed contract ID is accepted at configuration time and traps the next `compute_score`. That is a deliberate fail-closed choice (no silent stale score), and recovery is admin-gated via `set_identity_oracle(admin, valid_id)` or `set_use_feeder_fallback(admin, true)`.

**Resource footprint:** `test_cross_contract_compute_score_budget_bounds` (5 anchored VCs, `soroban-sdk 30.0.0` test harness, `budget().reset_default()`) enforces the documented cost guarantees: `delta_cpu <= 150,000`, `delta_mem <= 100,000` (live cross-contract minus feeder fallback), `live_cpu <= 500,000`, and `live_mem <= 300,000`. These are test-harness regression bounds, not mainnet fee-schedule gas. The live path reads one extra instance key (`IdentityOracle`) on `credit-oracle` and the single `VCAnchors(subject)` persistent entry on `identity-oracle`, which stores all of a subject's `VCRecord`s in one `Vec`; counting is an `O(N)` in-memory scan with an `O(1)` storage-key footprint. See [docs/scoring-spec.md](scoring-spec.md) for details.

---

## Data flow narrative

### 1. Subject establishes identity

The subject calls `anchor_did` on identity-oracle with an IPFS CID pointing to their DID document (a JSON-LD file stored off-chain). This anchors their decentralised identifier on-chain and emits a `DIDAnch` event.

### 2. Issuer anchors a verifiable credential

A trusted issuer (registered by the admin) calls `anchor_vc` with the subject's address and the SHA-256 hash of an off-chain VC JSON. The VC itself stays off-chain; only its hash is stored. After this call, `is_verified(subject)` returns `true`.

The [issuer onboarding guide](issuer-guide.md) walks through registration,
anchoring, verification, and revocation on testnet.

### 3. Feeder updates credit inputs

An off-chain indexer (the feeder) monitors the subject's on-chain activity, queries identity-oracle for their VC count, and periodically calls `set_vc_count` and `update_tx_stats` on credit-oracle to keep the scoring inputs fresh.

### 4. Lender records repayments

When a lender disburses a loan and the subject repays, the lender calls `record_repayment` on credit-oracle, flagging each repayment as on-time or late.

### 5. Score is computed

Anyone (the subject, a lender, or an application) calls `compute_score(subject)`. The contract reads the three input components, runs the weighted formula, clamps the result to 300–850, and persists a `ScoreRecord`.

### 6. Consumer reads the score

A lender UI or the TypeScript SDK calls `get_score(subject)` to read the last computed `ScoreRecord`. The SDK's `getScore()` method does this via a read-only simulation — no transaction fees required.
