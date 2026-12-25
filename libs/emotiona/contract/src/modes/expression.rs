use super::{
    Binary, Expr, InvalidProgram, Kind, check_id,
    compile::{VariableTypes, spend, variable_kind},
};
use crate::{
    Amount,
    round::{Context, Variable},
};
use std::collections::BTreeMap;

const MAX_EXPR_DEPTH: usize = 16;
const MAX_EXPR_NODES: usize = 64;
const TYPE_MISMATCH: &str = "mode expression type mismatch";
const OUT_OF_RANGE: &str = "mode expression arithmetic out of range";

impl Expr {
    pub(super) fn validate(
        &self,
        expected: Kind,
        variables: &VariableTypes<'_>,
        program_nodes: &mut usize,
    ) -> Result<(), InvalidProgram> {
        let mut nodes = MAX_EXPR_NODES;
        let actual = self.kind(variables, &mut nodes, 1)?;
        if actual != expected {
            return Err(InvalidProgram::TypeMismatch);
        }
        for _ in nodes..MAX_EXPR_NODES {
            spend(program_nodes)?;
        }
        Ok(())
    }

    fn kind(
        &self,
        variables: &VariableTypes<'_>,
        nodes: &mut usize,
        depth: usize,
    ) -> Result<Kind, InvalidProgram> {
        if depth > MAX_EXPR_DEPTH {
            return Err(InvalidProgram::Limit);
        }
        spend(nodes)?;
        match self {
            Self::Literal(value) => kind(*value).ok_or(InvalidProgram::TypeMismatch),
            Self::Read(scope, id) => variable_kind(variables, *scope, id),
            Self::IsSet(scope, id) => variable_kind(variables, *scope, id).map(|_| Kind::Flag),
            Self::DrawValue(id) => check_id(id).map(|_| Kind::Counter),
            Self::RunningTotal => Ok(Kind::Amount),
            Self::Not(value) => match value.kind(variables, nodes, depth + 1)? {
                Kind::Flag => Ok(Kind::Flag),
                _ => Err(InvalidProgram::TypeMismatch),
            },
            Self::Binary(op, left, right) => {
                let left = left.kind(variables, nodes, depth + 1)?;
                let right = right.kind(variables, nodes, depth + 1)?;
                op.result_kind(left, right)
                    .ok_or(InvalidProgram::TypeMismatch)
            }
        }
    }
}

pub(super) struct Inputs<'a, 'b> {
    pub context: &'a Context<'b>,
    pub draws: Option<&'a BTreeMap<String, u32>>,
}

impl Inputs<'_, '_> {
    pub fn flag(&self, expr: &Expr) -> Result<bool, &'static str> {
        flag(self.evaluate(expr)?)
    }

    pub fn counter(&self, expr: &Expr) -> Result<u32, &'static str> {
        match self.evaluate(expr)? {
            Variable::Counter(value) => Ok(value),
            _ => Err(TYPE_MISMATCH),
        }
    }

    pub fn amount(&self, expr: &Expr) -> Result<Amount, &'static str> {
        match self.evaluate(expr)? {
            Variable::Amount(value) => Ok(value),
            _ => Err(TYPE_MISMATCH),
        }
    }

    pub fn evaluate(&self, expr: &Expr) -> Result<Variable, &'static str> {
        match expr {
            Expr::Literal(value) => Ok(*value),
            Expr::Read(scope, id) => self
                .context
                .variable(*scope, id)
                .ok_or("unset mode variable"),
            Expr::IsSet(scope, id) => {
                Ok(Variable::Flag(self.context.variable(*scope, id).is_some()))
            }
            Expr::DrawValue(id) => self
                .draws
                .and_then(|draws| draws.get(id).copied())
                .map(Variable::Counter)
                .ok_or("unset spin draw"),
            Expr::RunningTotal => self
                .context
                .running_total()
                .as_amount()
                .map(Variable::Amount)
                .ok_or("running total exceeds the amount limit"),
            Expr::Not(value) => Ok(Variable::Flag(!self.flag(value)?)),
            Expr::Binary(op, left, right) => {
                let left = self.evaluate(left)?;
                match (op, left) {
                    (Binary::And, Variable::Flag(false)) | (Binary::Or, Variable::Flag(true)) => {
                        Ok(left)
                    }
                    _ => op.evaluate(left, self.evaluate(right)?),
                }
            }
        }
    }
}

impl Binary {
    fn result_kind(self, left: Kind, right: Kind) -> Option<Kind> {
        use Kind::{Amount, Counter, Flag};
        match (self, left, right) {
            (Self::Add | Self::Subtract | Self::Multiply, Counter, Counter) => Some(Counter),
            (Self::Add | Self::Subtract, Amount, Amount) => Some(Amount),
            (Self::Multiply, Amount, Counter) | (Self::Multiply, Counter, Amount) => Some(Amount),
            (Self::And | Self::Or, Flag, Flag) => Some(Flag),
            (Self::Equal, _, _) if left == right => Some(Flag),
            (Self::LessThan, Counter, Counter) | (Self::LessThan, Amount, Amount) => Some(Flag),
            _ => None,
        }
    }

    fn evaluate(self, left: Variable, right: Variable) -> Result<Variable, &'static str> {
        let left_kind = kind(left).ok_or(TYPE_MISMATCH)?;
        let right_kind = kind(right).ok_or(TYPE_MISMATCH)?;
        let result = self
            .result_kind(left_kind, right_kind)
            .ok_or(TYPE_MISMATCH)?;
        match self {
            Self::Equal => Ok(Variable::Flag(left == right)),
            Self::LessThan => Ok(Variable::Flag(number(left)? < number(right)?)),
            Self::And | Self::Or => Ok(Variable::Flag(flag(right)?)),
            Self::Add | Self::Subtract | Self::Multiply => {
                let left = number(left)?;
                let right = number(right)?;
                let value = match self {
                    Self::Add => left.checked_add(right),
                    Self::Subtract => left.checked_sub(right),
                    _ => left.checked_mul(right),
                }
                .ok_or(OUT_OF_RANGE)?;
                match result {
                    Kind::Counter => u32::try_from(value)
                        .map(Variable::Counter)
                        .map_err(|_| OUT_OF_RANGE),
                    Kind::Amount => Ok(Variable::Amount(Amount(value))),
                    Kind::Flag => Err(TYPE_MISMATCH),
                }
            }
        }
    }
}

fn kind(value: Variable) -> Option<Kind> {
    match value {
        Variable::Flag(_) => Some(Kind::Flag),
        Variable::Counter(_) => Some(Kind::Counter),
        Variable::Amount(_) => Some(Kind::Amount),
        Variable::Text(_) => None,
    }
}

fn flag(value: Variable) -> Result<bool, &'static str> {
    match value {
        Variable::Flag(value) => Ok(value),
        _ => Err(TYPE_MISMATCH),
    }
}

fn number(value: Variable) -> Result<u64, &'static str> {
    match value {
        Variable::Counter(value) => Ok(value.into()),
        Variable::Amount(value) => Ok(value.0),
        _ => Err(TYPE_MISMATCH),
    }
}
