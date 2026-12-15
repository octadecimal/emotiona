use std::collections::HashMap;

use crate::swaps::{Swap, SwapError};

use super::{Run, RunSpec};

/// Stage swaps against the unedited run of this spec. Each replacement
/// inherits the shuffled slot of the seed it replaces.
pub fn edited_order(spec: &RunSpec, run: &Run, swaps: &[Swap]) -> Result<Vec<u32>, SwapError> {
    let mut order = run.shuffled_seeds.clone();
    if swaps.is_empty() {
        return Ok(order);
    }
    let mut slots: HashMap<_, _> = order
        .iter()
        .enumerate()
        .map(|(slot, &seed)| (seed, slot))
        .collect();
    let key = |seed: u32| {
        seed.checked_sub(spec.seed)
            .and_then(|offset| run.draw_keys.get(offset as usize))
    };
    for (index, pair) in swaps.iter().enumerate() {
        let invalid = SwapError::InvalidPair { index };
        let slot = *slots.get(&pair.retained_seed).ok_or(invalid)?;
        let replacement = key(pair.replacement_seed).ok_or(invalid)?;
        if slots.contains_key(&pair.replacement_seed)
            || key(pair.retained_seed) != Some(replacement)
        {
            return Err(invalid);
        }
        slots.remove(&pair.retained_seed);
        slots.insert(pair.replacement_seed, slot);
        order[slot] = pair.replacement_seed;
    }
    Ok(order)
}
