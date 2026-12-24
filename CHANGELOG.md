# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `@educhain-academy/sdk` CLI (`educhain-cli`): added `did:create`, `vc:issue`, `vc:revoke`, and `score:read` commands targeting Stellar Testnet with `--help`, `--json`, human-readable output, `deployments.testnet.json` / env / flag contract resolution, and automatic secret-seed redaction (`docs/cli.md`)

- `credit-oracle`: store `identity-oracle` contract ID (`set_identity_oracle` / `get_identity_oracle`) and feeder fallback config flag (`set_use_feeder_fallback` / `get_use_feeder_fallback`) so `compute_score` reads live active VC counts via cross-contract `env.invoke_contract` (`get_active_vc_count`) while retaining the cached feeder path as an opt-in fallback
- Cross-contract integration tests covering live VC scoring, immediate revocation propagation, feeder fallback toggling, and Soroban budget bounds
- Documented cross-contract trust/failure model (deferred interface verification, fail-closed runtime trap, admin-gated recovery), `identity-oracle` storage layout, and test-enforced CPU/memory budget bounds in `docs/scoring-spec.md` and `docs/architecture.md`

## [0.1.0] - 2026-06-24

### Added

- `identity-oracle` contract: DID anchoring (`anchor_did`), VC hash registry (`anchor_vc`, `verify_vc`, `get_vc_count`, `is_verified`), VC revocation (`mark_vc_revoked`), issuer management (`register_issuer`)
- `credit-oracle` contract: skill score computation (`compute_score`, `get_score`), transaction stats ingestion (`update_tx_stats`), repayment recording (`record_repayment`), configurable scoring weights (`update_weights`), feeder/lender registration
- `revocation-registry` contract: single and batch VC revocation (`revoke`, `batch_revoke`, `is_revoked`)
- Composite scoring formula (300–850) with default weights: VC 40%, transaction volume 30%, repayment history 30%
- Cross-contract integration test suite (21 tests)
- TypeScript SDK (`@educhain-academy/sdk`): `getScore` method
- Testnet deployment of all three contracts
- Deployment script (`scripts/deploy.sh`)
- Docs: architecture, DID method spec, scoring spec

[Unreleased]: https://github.com/Primex-tech-labs/Educhain-Academy/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Primex-tech-labs/Educhain-Academy/releases/tag/v0.1.0
