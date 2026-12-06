# Contributing to Educhain-Academy

## ⚠️ Never commit secrets

**Stellar secret keys start with `S` and are 56 characters long.** Never commit them.

Common ways contributors accidentally expose secrets:
- Committing a `.env` file containing `STELLAR_SECRET_KEY=S...`
- Committing key files from `~/.config/stellar/identity/`
- Hardcoding a secret key in a test or script

GitHub's secret scanner will detect any committed Stellar secret key, flag your commit, and may restrict your account. The `.gitignore` already excludes `.env` files — do not work around it.

If you need a throwaway key for testing, generate one with `stellar keys generate` and let `stellar-cli` manage it locally. Never paste the secret into any file tracked by git.

---

## Prerequisites

- Rust stable (`rustup update stable`)
- `stellar-cli` 21+
- Node.js 18+
- pnpm (`npm i -g pnpm`)

## Setup

```bash
git clone https://github.com/Primex-tech-labs/Educhain-Academy.git
cd Educhain-Academy
pnpm install
cargo test --workspace
```

## Running tests

```bash
pnpm test
```

This runs all Rust and TypeScript tests. See [Scripts](#scripts) below for details.

## Test snapshots

Soroban tests use snapshots stored in `test_snapshots/` directories to capture expected contract state for deterministic verification. Snapshots are committed alongside code changes to ensure tests remain reproducible across environments.

### Updating snapshots

If you modify a Soroban contract (or its test), the snapshot may change. Update it with:

```bash
UPDATE_EXPECT=true cargo test --workspace
```

**Important:** Snapshot files must be committed in the same PR as the code change that causes them to change. Stale snapshots are a common source of CI failures and reviewer confusion.

For more details, see the [Soroban testutils snapshot documentation](https://docs.rs/soroban-sdk/latest/soroban_sdk/testutils/index.html).

## Scripts

Root-level commands for testing, linting, and building all Rust and TypeScript packages:

```bash
pnpm test    # Run Rust and TypeScript tests
pnpm lint    # Run Clippy and linters
pnpm build   # Build Rust and TypeScript packages
```

Each command:
- Exits with non-zero status if any sub-command fails
- Runs Rust tests first, then TypeScript tests
- Is the recommended way to validate before opening a PR

## Verification checklist

Run these from a clean checkout before opening a PR. Each command should end
with the output shown (exact counts vary by crate/version). Toolchain: Rust
stable (`rustup update stable`), Node.js 18+, and pnpm (`npm i -g pnpm`). Run
`pnpm install` once first so the pnpm commands work.

```bash
# Formatting -- must not reformat anything.
cargo fmt --all -- --check
# Expected: no output; exit code 0.

# Lints -- warnings are treated as errors.
cargo clippy --workspace -- -D warnings
# Expected final line:
#   Finished `dev` profile [unoptimized + debuginfo] target(s) in ...s

# Rust test suite.
cargo test --workspace
# Expected: one `test result: ok.` line per crate, each ending
#   `... passed; 0 failed; ...`

# TypeScript/SDK lint.
pnpm lint
# Expected: exit code 0 with no lint errors.

# Full test suite (Rust + TypeScript via Turborepo).
pnpm test
# Expected final summary:
#   Tasks: <N> successful, <N> total
#   ... Time: ...s
# and exit code 0.
```

If a check fails:

- `cargo fmt --all -- --check`: run `cargo fmt --all`, then commit the formatting.
- `cargo clippy --workspace -- -D warnings`: fix the lint (or add a narrowly
  scoped, justified `#[allow(...)]`) and re-run.
- `cargo test --workspace`: read the failing assertion. If a Soroban snapshot
  changed intentionally, update it with `UPDATE_EXPECT=true cargo test
  --workspace` and commit the snapshot in the same PR.
- `pnpm lint` / `pnpm test`: run from the repository root and make sure
  `pnpm install` has completed. Rust runs first, then TypeScript.

## PR guidelines

- Link the issue(s) in your PR description
- All tests must pass (`pnpm test`)
- Linting must pass (`pnpm lint`)
- Snapshot files must be committed if code changes them
- Follow conventional commit format (see below)
- Reference the issue number in your PR description
- Any PR that changes contract behavior, SDK methods, or public APIs must add an entry under `[Unreleased]` in [CHANGELOG.md](../CHANGELOG.md)

## Auth pattern for initialize functions

All `initialize` functions in protocol contracts **must** follow this exact order:

```rust
// Security pattern: check_already_initialized → admin.require_auth() → set_admin
pub fn initialize(env: Env, admin: Address) {
    if env.storage().instance().has(&DataKey::Admin) {
        panic!("already initialized");
    }
    admin.require_auth();
    env.storage().instance().set(&DataKey::Admin, &admin);
}
```

Rationale:
1. **Check already-initialized first** — rejects duplicate calls cheaply, before any auth overhead
2. **`require_auth()` second** — verifies the caller is authorized before any state is written
3. **Write state last** — storage is only touched after all checks pass

Do not reorder these steps. Inconsistent ordering makes security audits harder and can introduce subtle vulnerabilities. New contract functions that set privileged state must follow the same pattern.

## Commit format

```
type(scope): short description

feat(sdk): implement anchorDID wrapper
fix(identity-oracle): handle empty vc list in is_verified
docs(contributing): add contributing guidelines
test(revocation-registry): add batch revoke edge case
chore(deps): bump soroban-sdk to 25.3.1
```

Types: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`
