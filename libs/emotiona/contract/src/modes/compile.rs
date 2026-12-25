use super::{
    Action, CompiledProgram, Control, InvalidProgram, Kind, Program, Rule, Trigger, check_id,
};
use crate::round::{MAX_FEATURE_DEPTH, Scope};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

const MAX_MODES: usize = 64;
const MAX_INHERITANCE_DEPTH: usize = 16;
const MAX_RULES_PER_MODE: usize = 32;
const MAX_ACTIONS_PER_RULE: usize = 16;
const MAX_VARIABLES: usize = 64;
const MAX_PROGRAM_NODES: usize = 16_384;

pub(super) type VariableTypes<'a> = BTreeMap<(Scope, &'a str), Kind>;

pub(super) fn program(source: &Program) -> Result<CompiledProgram, InvalidProgram> {
    if source.modes.len() > MAX_MODES || source.variables.len() > MAX_VARIABLES {
        return Err(InvalidProgram::Limit);
    }
    check_id(&source.base)?;
    if !source.modes.contains_key(&source.base) {
        return Err(InvalidProgram::MissingMode);
    }

    let mut variables = VariableTypes::new();
    for (scope, id, kind) in &source.variables {
        check_id(id)?;
        if variables.insert((*scope, id), *kind).is_some() {
            return Err(InvalidProgram::DuplicateVariable);
        }
    }

    for (id, mode) in &source.modes {
        check_id(id)?;
        if let Some(parent) = &mode.parent {
            check_id(parent)?;
        }
        if mode.overrides.len() > MAX_RULES_PER_MODE {
            return Err(InvalidProgram::Limit);
        }
        for id in mode.overrides.keys() {
            check_id(id)?;
        }
    }

    let mut nodes = MAX_PROGRAM_NODES;
    let mut modes = BTreeMap::new();
    for id in source.modes.keys() {
        let mut rules = Vec::new();
        for (rule_id, trigger) in resolve_rules(source, id)? {
            if let Some(trigger) = trigger {
                validate_rule(source, trigger, &variables, &mut nodes)?;
                rules.push(Rule {
                    id: rule_id.into(),
                    trigger: trigger.clone(),
                });
            }
        }
        rules.sort_by(|a, b| {
            b.trigger
                .priority
                .cmp(&a.trigger.priority)
                .then(a.id.cmp(&b.id))
        });
        modes.insert(id.clone(), rules);
    }

    let mut visiting = BTreeSet::new();
    let mut depths = BTreeMap::new();
    for id in modes.keys() {
        if depth(id, &modes, &mut visiting, &mut depths)? > MAX_FEATURE_DEPTH {
            return Err(InvalidProgram::Limit);
        }
    }

    // Only executable modes participate in identity. An orphaned template can
    // still be edited or validated without affecting a detached round.
    let mut reachable = BTreeMap::new();
    collect_reachable(&source.base, &modes, &mut reachable);
    let declarations: Vec<_> = variables.into_iter().collect();
    let bytes = serde_json::to_vec(&(&source.base, declarations, reachable))
        .expect("the v1 mode program contains only serializable data");
    Ok(CompiledProgram {
        base: source.base.clone(),
        modes,
        program_hash: Sha256::digest(bytes).into(),
    })
}

fn resolve_rules<'a>(
    source: &'a Program,
    id: &'a str,
) -> Result<BTreeMap<&'a str, Option<&'a Trigger>>, InvalidProgram> {
    let mut chain = BTreeSet::new();
    let mut rules = BTreeMap::new();
    let mut next = Some(id);
    while let Some(mode_id) = next {
        if !chain.insert(mode_id) {
            return Err(InvalidProgram::InheritanceCycle);
        }
        if chain.len() > MAX_INHERITANCE_DEPTH {
            return Err(InvalidProgram::Limit);
        }
        let mode = source
            .modes
            .get(mode_id)
            .ok_or(InvalidProgram::MissingMode)?;
        for (id, trigger) in &mode.overrides {
            rules.entry(id.as_str()).or_insert(trigger.as_ref());
        }
        next = mode.parent.as_deref();
    }
    if rules.len() > MAX_RULES_PER_MODE {
        return Err(InvalidProgram::Limit);
    }
    Ok(rules)
}

fn validate_rule(
    source: &Program,
    trigger: &Trigger,
    variables: &VariableTypes<'_>,
    nodes: &mut usize,
) -> Result<(), InvalidProgram> {
    if trigger.actions.len() > MAX_ACTIONS_PER_RULE {
        return Err(InvalidProgram::Limit);
    }
    trigger.when.validate(Kind::Flag, variables, nodes)?;
    for action in &trigger.actions {
        spend(nodes)?;
        match action {
            Action::Set { scope, id, value } => {
                let kind = variable_kind(variables, *scope, id)?;
                value.validate(kind, variables, nodes)?;
            }
            Action::Draw { id, .. } => check_id(id)?,
            Action::Credit { id, amount } => {
                check_id(id)?;
                // A period and up to four decimal digits identify each credit.
                if id.len() > 59 {
                    return Err(InvalidProgram::Limit);
                }
                amount.validate(Kind::Amount, variables, nodes)?;
            }
        }
    }
    match &trigger.control {
        Some(Control::Push(mode)) => {
            check_id(mode)?;
            if mode == &source.base {
                return Err(InvalidProgram::PushToBase);
            }
            if !source.modes.contains_key(mode) {
                return Err(InvalidProgram::MissingMode);
            }
        }
        Some(Control::RevealLines(stops)) => {
            for stop in stops.iter() {
                stop.validate(Kind::Counter, variables, nodes)?;
            }
        }
        _ => {}
    }
    Ok(())
}

pub(super) fn spend(nodes: &mut usize) -> Result<(), InvalidProgram> {
    *nodes = nodes.checked_sub(1).ok_or(InvalidProgram::Limit)?;
    Ok(())
}

pub(super) fn variable_kind(
    variables: &VariableTypes<'_>,
    scope: Scope,
    id: &str,
) -> Result<Kind, InvalidProgram> {
    check_id(id)?;
    variables
        .get(&(scope, id))
        .copied()
        .ok_or(InvalidProgram::UnknownVariable)
}

fn pushes(rules: &[Rule]) -> impl Iterator<Item = &str> {
    rules.iter().filter_map(|rule| match &rule.trigger.control {
        Some(Control::Push(target)) => Some(target.as_str()),
        _ => None,
    })
}

fn depth<'a>(
    id: &'a str,
    modes: &'a BTreeMap<String, Vec<Rule>>,
    visiting: &mut BTreeSet<&'a str>,
    depths: &mut BTreeMap<&'a str, usize>,
) -> Result<usize, InvalidProgram> {
    if let Some(&depth) = depths.get(id) {
        return Ok(depth);
    }
    if !visiting.insert(id) {
        return Err(InvalidProgram::PushCycle);
    }
    let mut longest = 0;
    for target in pushes(&modes[id]) {
        longest = longest.max(1 + depth(target, modes, visiting, depths)?);
    }
    visiting.remove(id);
    depths.insert(id, longest);
    Ok(longest)
}

fn collect_reachable<'a>(
    id: &'a str,
    modes: &'a BTreeMap<String, Vec<Rule>>,
    reachable: &mut BTreeMap<&'a str, &'a [Rule]>,
) {
    let rules = modes[id].as_slice();
    if reachable.insert(id, rules).is_none() {
        for target in pushes(rules) {
            collect_reachable(target, modes, reachable);
        }
    }
}
