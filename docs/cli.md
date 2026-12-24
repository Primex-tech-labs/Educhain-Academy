# Educhain Academy Learner & Issuer CLI

`educhain-cli` (built into `@educhain-academy/sdk` at `packages/sdk/dist/cli.js`) lets learners and credential issuers interact with the Educhain Academy Protocol on Stellar Testnet from the terminal without a web frontend.

## Build & Help

```bash
pnpm --filter @educhain-academy/sdk build
node packages/sdk/dist/cli.js --help
```

## Security & Secret Handling

- Pass the signer seed via the `STELLAR_SECRET_KEY` environment variable (recommended so shell history does not record it) or `--key <seed>`.
- `score:read` is read-only and never requires a secret seed.
- Secrets are **never** printed to stdout/stderr or written to disk; any accidental occurrence of a 56-character `S...` seed in RPC error output is automatically redacted (`S...[REDACTED]`).

## Contract & Network Configuration

Contract IDs are resolved in order: CLI flags (`--identity-oracle`, `--credit-oracle`, `--revocation-registry`) -> environment variables (`IDENTITY_ORACLE_ID`, `CREDIT_ORACLE_ID`, `REVOCATION_REGISTRY_ID`) -> `./deployments.testnet.json` (override path with `--deployments <file>`).

Defaults target Stellar Testnet (`--rpc-url https://soroban-testnet.stellar.org`, `--network-passphrase "Test SDF Network ; September 2015"`).

## Commands

### 1. `did:create` — Anchor a DID Document CID

```bash
STELLAR_SECRET_KEY="<testnet-seed>" \
  node packages/sdk/dist/cli.js did:create \
  --cid bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi \
  --identity-oracle C...
```

### 2. `vc:issue` — Anchor a Verifiable Credential Hash

Provide either `--hash <64-char-hex>` (32-byte SHA-256 digest) or `--vc <payload>` (hashed with SHA-256 in-memory):

```bash
STELLAR_SECRET_KEY="<issuer-testnet-seed>" \
  node packages/sdk/dist/cli.js vc:issue \
  --subject G... \
  --hash 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef \
  --identity-oracle C... \
  --json
```

### 3. `vc:revoke` — Revoke a Verifiable Credential

```bash
STELLAR_SECRET_KEY="<issuer-testnet-seed>" \
  node packages/sdk/dist/cli.js vc:revoke \
  --hash 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef \
  --revocation-registry C...
```

### 4. `score:read` — Read a Learner's Skill Score

```bash
node packages/sdk/dist/cli.js score:read --subject G... --credit-oracle C... --json
```

Add `--json` to any command for structured JSON output on stdout (and JSON `{ "error": "..." }` on stderr when a failure occurs).
