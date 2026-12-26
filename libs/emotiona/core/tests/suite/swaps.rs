use emotiona_core::{
    Quotas, RunSpec, Volatility,
    swaps::{Swap, SwapError, apply_swaps, fingerprint},
};

#[test]
fn fingerprint_preserves_binary64_and_canonicalizes_signed_zero() {
    let mut spec = RunSpec {
        seed: 17,
        budget: 8,
        pool_size: 2,
        rtp_percent: -0.0,
        hit_percent: -0.0,
        volatility: Volatility::High,
        quotas: Quotas::Fixed([0, 0, 0, 2, 0, 0, 0, 0, 0]),
        thresholds: [-0.0, 0.5, 0.5000000000000001, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
    };
    let golden = "0e710fafc9fa3f8a87d14c6ff5b8db34cf6b68365ed199e4da9882b5e19a8b63";
    assert_eq!(apply_swaps(&spec, &[]).unwrap().fingerprint, golden);
    spec.rtp_percent = 0.0;
    spec.hit_percent = 0.0;
    spec.thresholds[0] = 0.0;
    assert_eq!(fingerprint(&spec, &[]), golden);
    spec.thresholds[2] = 0.5;
    assert_ne!(fingerprint(&spec, &[]), golden);
}

#[test]
fn rejects_invalid_pairs_without_a_sampling_order() {
    let spec = RunSpec {
        seed: 0,
        budget: 8,
        pool_size: 4,
        rtp_percent: 25.0,
        hit_percent: 50.0,
        volatility: Volatility::Medium,
        quotas: Quotas::Fitted,
        thresholds: [0.5, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
    };
    let first = Swap {
        retained_seed: 0,
        replacement_seed: 3,
    };
    for (retained_seed, replacement_seed) in [(3, 1), (0, 5), (3, 6), (3, 8), (3, 3), (3, u32::MAX)]
    {
        let invalid = Swap {
            retained_seed,
            replacement_seed,
        };
        assert_eq!(
            apply_swaps(&spec, &[first, invalid]),
            Err(SwapError::InvalidPair { index: 1 }),
            "{invalid:?}",
        );
    }
    assert_eq!(
        apply_swaps(&spec, &[]).unwrap().shuffled_seeds,
        [0, 4, 1, 2]
    );
    assert_eq!(
        apply_swaps(&spec, &[first]).unwrap().shuffled_seeds,
        [3, 4, 1, 2]
    );
    let revert = Swap {
        retained_seed: 3,
        replacement_seed: 0,
    };
    let edited = apply_swaps(&spec, &[first, revert]).unwrap();
    let original = apply_swaps(&spec, &[]).unwrap();
    assert_eq!(edited.shuffled_seeds, original.shuffled_seeds);
    assert_ne!(edited.fingerprint, original.fingerprint);
}
