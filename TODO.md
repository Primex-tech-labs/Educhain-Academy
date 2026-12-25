# TODO - Active VC count fix

- [x] Update `contracts/identity-oracle/src/lib.rs`
  - [x] Keep `get_vc_count` as a backward-compatible wrapper for `get_active_vc_count`
  - [x] Add `get_active_vc_count(env: Env, subject: Address) -> u32`
  - [x] Add unit test `test_get_active_vc_count_excludes_revoked`

- [x] Update documentation to reference `get_active_vc_count`
  - [x] `docs/architecture.md`
  - [x] Confirm/adjust `docs/scoring-spec.md` if it mentions vc_count semantics

- [x] Update any other repo references to `get_vc_count` (if found)
- [x] Run test suite
  - [x] `cargo test -p identity-oracle`
  - [x] `cargo test -p contracts` (or workspace tests)
