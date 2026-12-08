#[cfg(test)]
mod tests {
    use credit_oracle::{CreditOracle, CreditOracleClient, TxStats};
    use identity_oracle::{IdentityOracle, IdentityOracleClient};
    use revocation_registry::{RevocationRegistry, RevocationRegistryClient};
    use soroban_sdk::{testutils::Address as _, BytesN, Env, String};

    #[test]
    fn test_full_protocol_flow() {
        // 1. Create Env with mock_all_auths
        let env = Env::default();
        env.mock_all_auths();

        // 2. Register and initialize all 3 contracts
        let identity_id = env.register_contract(None, IdentityOracle);
        let credit_id = env.register_contract(None, CreditOracle);
        let _revocation_id = env.register_contract(None, RevocationRegistry);

        let identity = IdentityOracleClient::new(&env, &identity_id);
        let credit = CreditOracleClient::new(&env, &credit_id);
        let revocation = RevocationRegistryClient::new(&env, &_revocation_id);

        let admin = soroban_sdk::Address::generate(&env);
        identity.initialize(&admin);
        credit.initialize(&admin);
        revocation.initialize(&admin);

        // 3. Register an issuer in identity-oracle
        let issuer = soroban_sdk::Address::generate(&env);
        identity.register_issuer(&admin, &issuer);

        // 4. Call anchor_did for a test subject
        let subject = soroban_sdk::Address::generate(&env);
        let cid = String::from_str(&env, "ipfs://QmTestDID");
        identity.anchor_did(&subject, &cid);

        // 5. Call anchor_vc for the subject with a test hash
        let vc_hash = BytesN::from_array(&env, &[42u8; 32]);
        identity.anchor_vc(&issuer, &subject, &vc_hash);

        // 6. Assert is_verified returns true
        assert!(identity.is_verified(&subject));

        // 7. Register a lender and feeder in credit-oracle
        let lender = soroban_sdk::Address::generate(&env);
        let feeder = soroban_sdk::Address::generate(&env);
        credit.register_lender(&admin, &lender);
        credit.register_feeder(&admin, &feeder);

        // 8. Call set_vc_count(subject, 1)
        credit.set_vc_count(&feeder, &subject, &1);

        // 9. Call update_tx_stats with volume_30d = 500_000_000 stroops
        credit.update_tx_stats(
            &feeder,
            &subject,
            &TxStats {
                volume_30d: 500_000_000i128,
                tx_count_30d: 10,
                avg_counterparties: 3,
            },
        );

        // 10. Call record_repayment 5 times on_time=true
        for _ in 0..5 {
            credit.record_repayment(&lender, &subject, &100_000_000i128, &true);
        }

        // 11. Call compute_score
        let score = credit.compute_score(&subject);

        // 12. Assert score > 300
        assert!(score > 300, "expected score > 300, got {}", score);

        // 13. Assert score <= 850
        assert!(score <= 850, "expected score <= 850, got {}", score);
    }

    #[test]
    fn test_revoked_vc_lowers_score() {
        let env = Env::default();
        env.mock_all_auths();

        // Setup: register and initialize all 3 contracts
        let identity_id = env.register_contract(None, IdentityOracle);
        let credit_id = env.register_contract(None, CreditOracle);
        let revocation_id = env.register_contract(None, RevocationRegistry);

        let identity = IdentityOracleClient::new(&env, &identity_id);
        let credit = CreditOracleClient::new(&env, &credit_id);
        let _revocation = RevocationRegistryClient::new(&env, &revocation_id);

        let admin = soroban_sdk::Address::generate(&env);
        identity.initialize(&admin);
        credit.initialize(&admin);
        _revocation.initialize(&admin);

        let issuer = soroban_sdk::Address::generate(&env);
        identity.register_issuer(&admin, &issuer);

        let subject = soroban_sdk::Address::generate(&env);
        let cid = String::from_str(&env, "ipfs://QmTestDID");
        identity.anchor_did(&subject, &cid);

        let vc_hash = BytesN::from_array(&env, &[99u8; 32]);
        identity.anchor_vc(&issuer, &subject, &vc_hash);

        let lender = soroban_sdk::Address::generate(&env);
        let feeder = soroban_sdk::Address::generate(&env);
        credit.register_lender(&admin, &lender);
        credit.register_feeder(&admin, &feeder);

        // 1. Get initial score with vc_count = 1
        credit.set_vc_count(&feeder, &subject, &1);
        credit.update_tx_stats(
            &feeder,
            &subject,
            &TxStats {
                volume_30d: 500_000_000i128,
                tx_count_30d: 10,
                avg_counterparties: 3,
            },
        );
        for _ in 0..5 {
            credit.record_repayment(&lender, &subject, &100_000_000i128, &true);
        }
        let initial_score = credit.compute_score(&subject);
        assert!(initial_score > 300);

        // 2. Revoke the VC on identity-oracle
        identity.mark_vc_revoked(&issuer, &subject, &vc_hash);

        // 3. Assert is_verified returns false
        assert!(!identity.is_verified(&subject));

        // 4. Update vc_count to 0 and recompute score
        credit.set_vc_count(&feeder, &subject, &0);
        let new_score = credit.compute_score(&subject);

        // 5. Assert new score < initial score
        assert!(
            new_score < initial_score,
            "expected new_score ({}) < initial_score ({})",
            new_score,
            initial_score
        );
    }

    #[test]
    fn test_batch_revoke_integration() {
        let env = Env::default();
        env.mock_all_auths();

        // 1. Register and initialize all 3 contracts
        let identity_id = env.register_contract(None, IdentityOracle);
        let credit_id = env.register_contract(None, CreditOracle);
        let revocation_id = env.register_contract(None, RevocationRegistry);

        let identity = IdentityOracleClient::new(&env, &identity_id);
        let credit = CreditOracleClient::new(&env, &credit_id);
        let revocation = RevocationRegistryClient::new(&env, &revocation_id);

        let admin = soroban_sdk::Address::generate(&env);
        identity.initialize(&admin);
        credit.initialize(&admin);
        revocation.initialize(&admin);

        // 2. Register issuer
        let issuer = soroban_sdk::Address::generate(&env);
        identity.register_issuer(&admin, &issuer);

        // 3. Create subject and DID
        let subject = soroban_sdk::Address::generate(&env);
        let cid = String::from_str(&env, "ipfs://QmBatchTestDID");
        identity.anchor_did(&subject, &cid);

        // 4. Anchor 5 VCs for the subject
        let mut vc_hashes = soroban_sdk::Vec::new(&env);
        for i in 0..5u8 {
            let mut hash_arr = [0u8; 32];
            hash_arr[0] = i;
            let vc_hash = BytesN::from_array(&env, &hash_arr);
            identity.anchor_vc(&issuer, &subject, &vc_hash);
            vc_hashes.push_back(vc_hash);
        }

        // 5. Assert is_verified is true (5 active VCs)
        assert!(identity.is_verified(&subject));

        // 6. Assert get_vc_count returns 5
        assert_eq!(identity.get_vc_count(&subject), 5);

        // 7. Create a vector of the first 3 hashes to batch revoke
        let mut batch_revoke_hashes = soroban_sdk::Vec::new(&env);
        for i in 0..3usize {
            batch_revoke_hashes.push_back(vc_hashes.get(i as u32).unwrap());
        }

        // 8. Batch revoke the 3 VCs on revocation-registry
        revocation.batch_revoke(&issuer, &batch_revoke_hashes);

        // 9. Assert is_revoked returns true for each of the 3 revoked hashes
        for i in 0..3usize {
            let revoked_hash = vc_hashes.get(i as u32).unwrap();
            assert!(
                revocation.is_revoked(&revoked_hash),
                "VC hash {} should be revoked",
                i
            );
        }

        // 10. Assert is_revoked returns false for the 2 non-revoked hashes
        for i in 3..5usize {
            let active_hash = vc_hashes.get(i as u32).unwrap();
            assert!(
                !revocation.is_revoked(&active_hash),
                "VC hash {} should not be revoked",
                i
            );
        }

        // 11. Mark the 3 VCs as revoked on identity-oracle
        for i in 0..3usize {
            let revoked_hash = vc_hashes.get(i as u32).unwrap();
            identity.mark_vc_revoked(&issuer, &subject, &revoked_hash);
        }

        // 12. Assert is_verified is still true (2 active VCs remain)
        assert!(
            identity.is_verified(&subject),
            "Subject should still be verified with 2 active VCs"
        );

        // 13. Assert get_vc_count returns 5 (total count unchanged)
        assert_eq!(
            identity.get_vc_count(&subject),
            5,
            "Total VC count should remain 5"
        );

        // 14. Setup credit-oracle to test score changes
        let lender = soroban_sdk::Address::generate(&env);
        let feeder = soroban_sdk::Address::generate(&env);
        credit.register_lender(&admin, &lender);
        credit.register_feeder(&admin, &feeder);

        // 15. Set initial VC count to 5 and compute score
        credit.set_vc_count(&feeder, &subject, &5);
        credit.update_tx_stats(
            &feeder,
            &subject,
            &TxStats {
                volume_30d: 500_000_000i128,
                tx_count_30d: 10,
                avg_counterparties: 3,
            },
        );
        for _ in 0..5 {
            credit.record_repayment(&lender, &subject, &100_000_000i128, &true);
        }
        let score_with_5_vcs = credit.compute_score(&subject);

        // 16. Update VC count to 2 (after batch revocation) and recompute score
        credit.set_vc_count(&feeder, &subject, &2);
        let score_with_2_vcs = credit.compute_score(&subject);

        // 17. Assert score decreased due to fewer active VCs
        assert!(
            score_with_2_vcs < score_with_5_vcs,
            "Score with 2 VCs ({}) should be less than score with 5 VCs ({})",
            score_with_2_vcs,
            score_with_5_vcs
        );
    }

    #[test]
    fn test_cross_contract_compute_score_uses_live_active_vc_count() {
        let env = Env::default();
        env.mock_all_auths();

        let identity_id = env.register(IdentityOracle, ());
        let credit_id = env.register(CreditOracle, ());

        let identity = IdentityOracleClient::new(&env, &identity_id);
        let credit = CreditOracleClient::new(&env, &credit_id);

        let admin = soroban_sdk::Address::generate(&env);
        identity.initialize(&admin);
        credit.initialize(&admin);
        credit.set_identity_oracle(&admin, &identity_id);

        let issuer = soroban_sdk::Address::generate(&env);
        identity.register_issuer(&admin, &issuer);

        let subject = soroban_sdk::Address::generate(&env);

        // With 0 VCs anchored and no feeder set_vc_count calls, base score is 300
        let score_zero = credit.compute_score(&subject);
        assert_eq!(score_zero, 300);
        assert_eq!(credit.get_score(&subject).unwrap().vc_count, 0);

        // Anchor 3 VCs directly in identity-oracle without touching credit-oracle's feeder cache
        for i in 1u8..=3 {
            let vc_hash = BytesN::from_array(&env, &[i; 32]);
            identity.anchor_vc(&issuer, &subject, &vc_hash);
        }

        let score_three = credit.compute_score(&subject);
        // 3 VCs -> vc_score=60, composite=(60*40)/100=24, score=300+24*550/100=432
        assert_eq!(score_three, 432);
        let record = credit.get_score(&subject).unwrap();
        assert_eq!(record.vc_count, 3);
        assert_eq!(record.score, 432);
    }

    #[test]
    fn test_cross_contract_revocation_propagates_immediately_without_feeder() {
        let env = Env::default();
        env.mock_all_auths();

        let identity_id = env.register(IdentityOracle, ());
        let credit_id = env.register(CreditOracle, ());

        let identity = IdentityOracleClient::new(&env, &identity_id);
        let credit = CreditOracleClient::new(&env, &credit_id);

        let admin = soroban_sdk::Address::generate(&env);
        identity.initialize(&admin);
        credit.initialize(&admin);
        credit.set_identity_oracle(&admin, &identity_id);

        let issuer = soroban_sdk::Address::generate(&env);
        let feeder = soroban_sdk::Address::generate(&env);
        let lender = soroban_sdk::Address::generate(&env);
        identity.register_issuer(&admin, &issuer);
        credit.register_feeder(&admin, &feeder);
        credit.register_lender(&admin, &lender);

        let subject = soroban_sdk::Address::generate(&env);
        // Deliberately populate stale feeder cache with 5 to prove live query takes precedence
        credit.set_vc_count(&feeder, &subject, &5);
        credit.update_tx_stats(
            &feeder,
            &subject,
            &TxStats {
                volume_30d: 500_000_000i128,
                tx_count_30d: 10,
                avg_counterparties: 3,
            },
        );
        for _ in 0..5 {
            credit.record_repayment(&lender, &subject, &100_000_000i128, &true);
        }

        // Anchor 3 VCs
        let vc1 = BytesN::from_array(&env, &[11u8; 32]);
        let vc2 = BytesN::from_array(&env, &[22u8; 32]);
        let vc3 = BytesN::from_array(&env, &[33u8; 32]);
        identity.anchor_vc(&issuer, &subject, &vc1);
        identity.anchor_vc(&issuer, &subject, &vc2);
        identity.anchor_vc(&issuer, &subject, &vc3);

        let score_3_active = credit.compute_score(&subject);
        assert_eq!(credit.get_score(&subject).unwrap().vc_count, 3);

        // Revoke 2 VCs on identity-oracle (no feeder set_vc_count update!)
        identity.mark_vc_revoked(&issuer, &subject, &vc1);
        identity.mark_vc_revoked(&issuer, &subject, &vc2);
        assert_eq!(identity.get_active_vc_count(&subject), 1);

        let score_1_active = credit.compute_score(&subject);
        assert_eq!(credit.get_score(&subject).unwrap().vc_count, 1);
        assert!(
            score_1_active < score_3_active,
            "expected score after revoking 2 VCs ({}) < initial score ({})",
            score_1_active,
            score_3_active
        );

        // Revoke final VC -> active count drops to 0 and score drops further
        identity.mark_vc_revoked(&issuer, &subject, &vc3);
        assert!(!identity.is_verified(&subject));

        let score_0_active = credit.compute_score(&subject);
        assert_eq!(credit.get_score(&subject).unwrap().vc_count, 0);
        assert!(
            score_0_active < score_1_active,
            "expected score after revoking all VCs ({}) < score with 1 VC ({})",
            score_0_active,
            score_1_active
        );

        // Symmetric precedence check: enabling fallback restores the cached feeder value (5)
        credit.set_use_feeder_fallback(&admin, &true);
        let score_cached_5 = credit.compute_score(&subject);
        assert_eq!(credit.get_score(&subject).unwrap().vc_count, 5);
        assert!(score_cached_5 > score_3_active);
    }

    #[test]
    fn test_cross_contract_feeder_fallback_flag() {
        let env = Env::default();
        env.mock_all_auths();

        let identity_id = env.register(IdentityOracle, ());
        let credit_id = env.register(CreditOracle, ());

        let identity = IdentityOracleClient::new(&env, &identity_id);
        let credit = CreditOracleClient::new(&env, &credit_id);

        let admin = soroban_sdk::Address::generate(&env);
        identity.initialize(&admin);
        credit.initialize(&admin);
        credit.set_identity_oracle(&admin, &identity_id);

        let issuer = soroban_sdk::Address::generate(&env);
        let feeder = soroban_sdk::Address::generate(&env);
        identity.register_issuer(&admin, &issuer);
        credit.register_feeder(&admin, &feeder);

        let subject = soroban_sdk::Address::generate(&env);
        let vc1 = BytesN::from_array(&env, &[1u8; 32]);
        let vc2 = BytesN::from_array(&env, &[2u8; 32]);
        let vc3 = BytesN::from_array(&env, &[3u8; 32]);
        identity.anchor_vc(&issuer, &subject, &vc1);
        identity.anchor_vc(&issuer, &subject, &vc2);
        identity.anchor_vc(&issuer, &subject, &vc3);

        // Feeder cache holds a different value (1) than live active VCs (3)
        credit.set_vc_count(&feeder, &subject, &1);

        // Default (use_feeder_fallback = false): reads live 3 VCs from identity-oracle
        let live_score = credit.compute_score(&subject);
        assert_eq!(credit.get_score(&subject).unwrap().vc_count, 3);

        // Enable feeder fallback: reads cached 1 VC from credit-oracle storage
        credit.set_use_feeder_fallback(&admin, &true);
        let fallback_score = credit.compute_score(&subject);
        assert_eq!(credit.get_score(&subject).unwrap().vc_count, 1);
        assert!(fallback_score < live_score);

        // Revoking live VCs does not affect score while fallback is enabled
        identity.mark_vc_revoked(&issuer, &subject, &vc1);
        identity.mark_vc_revoked(&issuer, &subject, &vc2);
        identity.mark_vc_revoked(&issuer, &subject, &vc3);
        let still_fallback_score = credit.compute_score(&subject);
        assert_eq!(still_fallback_score, fallback_score);
        assert_eq!(credit.get_score(&subject).unwrap().vc_count, 1);

        // Disable feeder fallback: resumes live cross-contract reads (now 0 active VCs)
        credit.set_use_feeder_fallback(&admin, &false);
        let resumed_live_score = credit.compute_score(&subject);
        assert_eq!(credit.get_score(&subject).unwrap().vc_count, 0);
        assert_eq!(resumed_live_score, 300);
    }

    #[test]
    fn test_cross_contract_compute_score_budget_bounds() {
        let env = Env::default();
        env.mock_all_auths();

        let identity_id = env.register(IdentityOracle, ());
        let credit_id = env.register(CreditOracle, ());
        let identity = IdentityOracleClient::new(&env, &identity_id);
        let credit = CreditOracleClient::new(&env, &credit_id);

        let admin = soroban_sdk::Address::generate(&env);
        let issuer = soroban_sdk::Address::generate(&env);
        let feeder = soroban_sdk::Address::generate(&env);
        let subject = soroban_sdk::Address::generate(&env);

        identity.initialize(&admin);
        identity.register_issuer(&admin, &issuer);
        credit.initialize(&admin);
        credit.register_feeder(&admin, &feeder);
        credit.set_identity_oracle(&admin, &identity_id);
        credit.set_vc_count(&feeder, &subject, &5);

        for i in 1u8..=5 {
            let vc_hash = BytesN::from_array(&env, &[i; 32]);
            identity.anchor_vc(&issuer, &subject, &vc_hash);
        }

        // Measure feeder-fallback path
        credit.set_use_feeder_fallback(&admin, &true);
        env.cost_estimate().budget().reset_default();
        let score_fallback = credit.compute_score(&subject);
        let fb_cpu = env.cost_estimate().budget().cpu_instruction_cost();
        let fb_mem = env.cost_estimate().budget().memory_bytes_cost();

        // Measure live cross-contract path (5 anchored VCs)
        credit.set_use_feeder_fallback(&admin, &false);
        env.cost_estimate().budget().reset_default();
        let score_live = credit.compute_score(&subject);
        let live_cpu = env.cost_estimate().budget().cpu_instruction_cost();
        let live_mem = env.cost_estimate().budget().memory_bytes_cost();

        assert_eq!(score_fallback, score_live);
        assert!(live_cpu > fb_cpu);
        assert!(live_mem > fb_mem);
        // Guardrail upper bounds for cross-contract overhead (5 anchored VCs in test harness)
        let delta_cpu = live_cpu - fb_cpu;
        let delta_mem = live_mem - fb_mem;
        assert!(
            delta_cpu <= 150_000,
            "unexpected cross-contract CPU delta: {}",
            delta_cpu
        );
        assert!(
            delta_mem <= 100_000,
            "unexpected cross-contract memory delta: {}",
            delta_mem
        );
        assert!(live_cpu <= 500_000);
        assert!(live_mem <= 300_000);
    }

    #[test]
    fn test_misconfigured_identity_oracle_fails_closed_and_recovers_via_fallback() {
        let env = Env::default();
        env.mock_all_auths();

        // Point identity_oracle to RevocationRegistry, which does not expose get_active_vc_count
        let wrong_contract_id = env.register(RevocationRegistry, ());
        let credit_id = env.register(CreditOracle, ());
        let credit = CreditOracleClient::new(&env, &credit_id);

        let admin = soroban_sdk::Address::generate(&env);
        let feeder = soroban_sdk::Address::generate(&env);
        let subject = soroban_sdk::Address::generate(&env);

        credit.initialize(&admin);
        credit.register_feeder(&admin, &feeder);
        credit.set_vc_count(&feeder, &subject, &2);
        credit.set_identity_oracle(&admin, &wrong_contract_id);

        // Live path fails closed rather than returning a silent stale score
        assert!(credit.try_compute_score(&subject).is_err());

        // Recovery 1: enabling feeder fallback serves the cached feeder count
        credit.set_use_feeder_fallback(&admin, &true);
        let recovered_score = credit.compute_score(&subject);
        assert_eq!(credit.get_score(&subject).unwrap().vc_count, 2);
        assert!(recovered_score > 300);

        // Recovery 2: re-point at a valid identity-oracle and disable fallback.
        // The live cross-contract count (3) must override the stale feeder cache (2).
        let identity_id = env.register(IdentityOracle, ());
        let identity = IdentityOracleClient::new(&env, &identity_id);
        let issuer = soroban_sdk::Address::generate(&env);
        identity.initialize(&admin);
        identity.register_issuer(&admin, &issuer);
        for i in 1u8..=3 {
            identity.anchor_vc(&issuer, &subject, &BytesN::from_array(&env, &[i; 32]));
        }
        assert_eq!(identity.get_active_vc_count(&subject), 3);

        credit.set_identity_oracle(&admin, &identity_id);
        credit.set_use_feeder_fallback(&admin, &false);
        credit.compute_score(&subject);
        assert_eq!(
            credit.get_score(&subject).unwrap().vc_count,
            3,
            "live cross-contract count must override the stale feeder cache"
        );
    }
}
