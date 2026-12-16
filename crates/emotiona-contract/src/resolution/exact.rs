use super::require;
use crate::Amount;
use serde::Deserialize;

const MAX: u128 = u64::MAX as u128;
const UNITS_PER_WAGER: u128 = 1_000_000;

#[derive(Clone, Copy)]
struct Ratio {
    numerator: u128,
    denominator: u128,
}

fn gcd(mut left: u128, mut right: u128) -> u128 {
    while right != 0 {
        (left, right) = (right, left % right);
    }
    left
}

fn digits(value: &str, limit: usize, leading_zeros: bool) -> Result<u128, &'static str> {
    require(
        !value.is_empty()
            && value.len() <= limit
            && value.bytes().all(|byte| byte.is_ascii_digit())
            && (leading_zeros || value.len() == 1 || !value.starts_with('0')),
        "invalid exact literal",
    )?;
    value.parse().map_err(|_| "invalid exact literal")
}

impl Ratio {
    fn reduced(numerator: u128, denominator: u128) -> Result<Self, &'static str> {
        require(denominator != 0, "zero denominator")?;
        let divisor = gcd(numerator, denominator);
        let numerator = numerator / divisor;
        let denominator = denominator / divisor;
        require(numerator <= MAX && denominator <= MAX, "ratio overflow")?;
        Ok(Self {
            numerator,
            denominator,
        })
    }

    fn literal(text: &str) -> Result<Self, &'static str> {
        if let Some((numerator, denominator)) = text.split_once('/') {
            let numerator = digits(numerator, 20, false)?;
            let denominator = digits(denominator, 20, false)?;
            require(numerator <= MAX && denominator <= MAX, "ratio overflow")?;
            Self::reduced(numerator, denominator)
        } else if let Some((whole, fraction)) = text.split_once('.') {
            let whole = digits(whole, 20, false)?;
            let fraction_value = digits(fraction, 19, true)?;
            let scale = 10_u128.pow(fraction.len() as u32);
            // At most 39 digits. Check the wide intermediate before reduction.
            let numerator = whole
                .checked_mul(scale)
                .and_then(|scaled| scaled.checked_add(fraction_value))
                .ok_or("ratio overflow")?;
            Self::reduced(numerator, scale)
        } else {
            Self::reduced(digits(text, 20, false)?, 1)
        }
    }

    fn apply(self, operator: &str, right: Self) -> Result<Self, &'static str> {
        // Products of two reduced u64 components always fit in u128.
        match operator {
            "+" => {
                let shared = gcd(self.denominator, right.denominator);
                let left_scale = right.denominator / shared;
                let right_scale = self.denominator / shared;
                let numerator = (self.numerator * left_scale)
                    .checked_add(right.numerator * right_scale)
                    .ok_or("ratio overflow")?;
                Self::reduced(numerator, self.denominator * left_scale)
            }
            "*" => Self::reduced(
                self.numerator * right.numerator,
                self.denominator * right.denominator,
            ),
            "/" => Self::reduced(
                self.numerator * right.denominator,
                self.denominator * right.numerator,
            ),
            _ => unreachable!("only the three arithmetic operators are evaluated"),
        }
    }

    fn quantize(self, policy: Quantize) -> Result<Amount, &'static str> {
        let scaled = self.numerator * UNITS_PER_WAGER;
        let remainder = scaled % self.denominator;
        let units = scaled / self.denominator;
        let units = match policy {
            Quantize::Exact if remainder != 0 => return Err("award is off the v1 unit grid"),
            Quantize::HalfUp if remainder * 2 >= self.denominator => units + 1,
            _ => units,
        };
        u64::try_from(units)
            .map(Amount)
            .map_err(|_| "award overflow")
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(try_from = "String")]
pub(super) enum Quantize {
    Exact,
    Floor,
    HalfUp,
}

impl TryFrom<String> for Quantize {
    type Error = &'static str;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        match value.as_str() {
            "exact" => Ok(Self::Exact),
            "floor" => Ok(Self::Floor),
            "half-up" => Ok(Self::HalfUp),
            _ => Err("invalid award quantization"),
        }
    }
}

pub(super) fn award(tokens: &[String], policy: Quantize) -> Result<Amount, &'static str> {
    let mut stack = Vec::<Ratio>::with_capacity(tokens.len());
    for token in tokens {
        match token.as_str() {
            "+" | "*" | "/" => {
                let right = stack.pop().ok_or("invalid award expression")?;
                let left = stack.pop().ok_or("invalid award expression")?;
                stack.push(left.apply(token, right)?);
            }
            literal => stack.push(Ratio::literal(literal)?),
        }
    }
    let [ratio] = stack.as_slice() else {
        return Err("invalid award expression");
    };
    ratio.quantize(policy)
}
