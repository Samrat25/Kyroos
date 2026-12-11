/// Fixed-point directed-rounding Blend V2 math (zero floating point).
/// All scales match Blend V2 and SEP-40 standards:
/// - Token & factor scale: 1e7 (`SCALAR_7`)
/// - Blend b_rate / d_rate scale: 1e12 (`SCALAR_12`)
/// - Oracle SEP-40 price scale: 1e14 (`SCALAR_14`)
/// - Basis points denominator: 10_000 (`BPS_DENOM`)
pub const SCALAR_7: i128 = 10_000_000;
pub const SCALAR_12: i128 = 1_000_000_000_000;
pub const SCALAR_14: i128 = 100_000_000_000_000;
pub const BPS_DENOM: i128 = 10_000;

/// 256-bit unsigned integer (little-endian 64-bit limbs) for exact intermediate products.
#[derive(Copy, Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]
struct U256Limbs([u64; 4]);

impl U256Limbs {
    const ZERO: Self = Self([0, 0, 0, 0]);

    fn from_u128(v: u128) -> Self {
        Self([v as u64, (v >> 64) as u64, 0, 0])
    }

    fn to_u128(self) -> Option<u128> {
        if self.0[2] != 0 || self.0[3] != 0 {
            return None;
        }
        Some((self.0[0] as u128) | ((self.0[1] as u128) << 64))
    }

    fn mul_u128(self, rhs: u128) -> Option<Self> {
        let r0 = rhs as u64 as u128;
        let r1 = (rhs >> 64) as u64 as u128;
        let mut out = [0u128; 5];

        for (i, &limb) in self.0.iter().enumerate() {
            let l = limb as u128;
            let p0 = l * r0;
            out[i] += p0 & 0xFFFF_FFFF_FFFF_FFFF;
            out[i + 1] += p0 >> 64;

            let p1 = l * r1;
            out[i + 1] += p1 & 0xFFFF_FFFF_FFFF_FFFF;
            if i + 2 < 5 {
                out[i + 2] += p1 >> 64;
            } else if (p1 >> 64) != 0 {
                return None;
            }
        }

        for i in 0..4 {
            let carry = out[i] >> 64;
            out[i] &= 0xFFFF_FFFF_FFFF_FFFF;
            out[i + 1] += carry;
        }
        if out[4] != 0 {
            return None;
        }
        Some(Self([
            out[0] as u64,
            out[1] as u64,
            out[2] as u64,
            out[3] as u64,
        ]))
    }

    fn cmp_val(self, rhs: Self) -> core::cmp::Ordering {
        for i in (0..4).rev() {
            if self.0[i] != rhs.0[i] {
                return self.0[i].cmp(&rhs.0[i]);
            }
        }
        core::cmp::Ordering::Equal
    }

    fn sub(self, rhs: Self) -> Self {
        let mut out = [0u64; 4];
        let mut borrow = 0u128;
        for (i, slot) in out.iter_mut().enumerate() {
            let a = self.0[i] as u128;
            let b = (rhs.0[i] as u128) + borrow;
            if a >= b {
                *slot = (a - b) as u64;
                borrow = 0;
            } else {
                *slot = ((1u128 << 64) + a - b) as u64;
                borrow = 1;
            }
        }
        Self(out)
    }

    fn shl1_with_bit(self, bit: u64) -> Self {
        Self([
            (self.0[0] << 1) | (bit & 1),
            (self.0[1] << 1) | (self.0[0] >> 63),
            (self.0[2] << 1) | (self.0[1] >> 63),
            (self.0[3] << 1) | (self.0[2] >> 63),
        ])
    }

    fn bit(&self, idx: usize) -> u64 {
        (self.0[idx / 64] >> (idx % 64)) & 1
    }

    fn set_bit(&mut self, idx: usize) {
        self.0[idx / 64] |= 1u64 << (idx % 64);
    }

    fn div_rem(self, denom: Self) -> Option<(Self, Self)> {
        if denom == Self::ZERO {
            return None;
        }
        let mut q = Self::ZERO;
        let mut r = Self::ZERO;
        for i in (0..256).rev() {
            r = r.shl1_with_bit(self.bit(i));
            if r.cmp_val(denom) != core::cmp::Ordering::Less {
                r = r.sub(denom);
                q.set_bit(i);
            }
        }
        Some((q, r))
    }
}

/// Computes `floor(a * b / denom)` for non-negative `i128` inputs without intermediate overflow.
pub fn mul_div_floor(a: i128, b: i128, denom: i128) -> Option<i128> {
    if a < 0 || b < 0 || denom <= 0 {
        return None;
    }
    let prod = U256Limbs::from_u128(a as u128).mul_u128(b as u128)?;
    let (q, _) = prod.div_rem(U256Limbs::from_u128(denom as u128))?;
    let val = q.to_u128()?;
    i128::try_from(val).ok()
}

/// Computes `ceil(a * b / denom)` for non-negative `i128` inputs without intermediate overflow.
pub fn mul_div_ceil(a: i128, b: i128, denom: i128) -> Option<i128> {
    if a < 0 || b < 0 || denom <= 0 {
        return None;
    }
    let prod = U256Limbs::from_u128(a as u128).mul_u128(b as u128)?;
    let (q, r) = prod.div_rem(U256Limbs::from_u128(denom as u128))?;
    let mut val = q.to_u128()?;
    if r != U256Limbs::ZERO {
        val = val.checked_add(1)?;
    }
    i128::try_from(val).ok()
}

/// Floor underlying collateral tokens: `floor(b_tokens * b_rate / 1e12)`.
pub fn underlying_collateral_floor(b_tokens: i128, b_rate: i128) -> Option<i128> {
    mul_div_floor(b_tokens, b_rate, SCALAR_12)
}

/// Ceil underlying debt tokens: `ceil(d_tokens * d_rate / 1e12)`.
pub fn underlying_debt_ceil(d_tokens: i128, d_rate: i128) -> Option<i128> {
    mul_div_ceil(d_tokens, d_rate, SCALAR_12)
}

/// Floor d_tokens burned for a repayment amount: `floor(repay_u * 1e12 / d_rate)`.
pub fn d_tokens_burned_floor(repay_u: i128, d_rate: i128) -> Option<i128> {
    mul_div_floor(repay_u, SCALAR_12, d_rate)
}

/// Ceil b_tokens burned for a collateral withdrawal amount: `ceil(withdraw_u * 1e12 / b_rate)`.
pub fn b_tokens_burned_ceil(withdraw_u: i128, b_rate: i128) -> Option<i128> {
    mul_div_ceil(withdraw_u, SCALAR_12, b_rate)
}

/// Computes single-pair Blend Health Factor at 1e7 scale (floor).
/// `HF_7 = floor((col_u * p_col * c_factor * l_factor) / (debt_u * p_debt * 1e7))`.
pub fn compute_health_factor_7(
    col_u: i128,
    p_col_14: i128,
    c_factor_7: i128,
    debt_u: i128,
    p_debt_14: i128,
    l_factor_7: i128,
) -> Option<i128> {
    if col_u < 0
        || p_col_14 <= 0
        || c_factor_7 <= 0
        || debt_u < 0
        || p_debt_14 <= 0
        || l_factor_7 <= 0
    {
        return None;
    }
    if debt_u == 0 {
        return Some(i128::MAX);
    }
    let num = U256Limbs::from_u128(col_u as u128)
        .mul_u128(p_col_14 as u128)?
        .mul_u128(c_factor_7 as u128)?
        .mul_u128(l_factor_7 as u128)?;
    let den = U256Limbs::from_u128(debt_u as u128)
        .mul_u128(p_debt_14 as u128)?
        .mul_u128(SCALAR_7 as u128)?;
    let (q, _) = num.div_rem(den)?;
    let val = q.to_u128()?;
    i128::try_from(val).ok()
}

/// Computes cross-margined Health Factor across multiple reserves (all values at 1e28 precision numerator/denominator).
/// `col_weighted_sum = sum(col_u_i * p_i_14 * c_factor_i_7)` (scaled by 1e28),
/// `debt_weighted_sum = sum(debt_u_j * p_j_14 * 1e7 / l_factor_j_7)`.
/// Uses direct U256 accumulation for exact pool-wide HF_7.
pub fn compute_pool_hf_7(
    col_terms: &[(i128, i128, i128)],  // (col_u, p_14, c_factor_7)
    debt_terms: &[(i128, i128, i128)], // (debt_u, p_14, l_factor_7)
) -> Option<i128> {
    // Common scale: divide each collateral term by 1e14 -> 1e14 USD-14*7? Wait:
    // col_u (1e7) * p (1e14) * c (1e7) = 1e28.
    // To sum cleanly into u128 without overflow: divide each term by 1e7? Wait: keep exact U256 or
    // scale to USD_14 * 1e7 (i.e. / 1e7) or keep USD_14 * 1e14:
    // Actually `col_u * p * c` is <= ~1e30 for $100B, easily fits in u128 (3.4e38)!
    let mut eff_col_sum: u128 = 0;
    for &(col_u, p_14, c_7) in col_terms {
        if col_u < 0 || p_14 <= 0 || c_7 < 0 {
            return None;
        }
        let term = (col_u as u128)
            .checked_mul(p_14 as u128)?
            .checked_mul(c_7 as u128)?;
        eff_col_sum = eff_col_sum.checked_add(term)?;
    }

    // For debt: debt_u (1e7) * p (1e14) * (1e7 / l_factor_7) -> keep exact per-term ceil:
    // debt_usd_eff_28 = ceil(debt_u * p_14 * SCALAR_7 * SCALAR_7 / l_factor_7)
    let mut eff_debt_sum: u128 = 0;
    for &(debt_u, p_14, l_7) in debt_terms {
        if debt_u < 0 || p_14 <= 0 || l_7 <= 0 {
            return None;
        }
        if debt_u == 0 {
            continue;
        }
        let num = U256Limbs::from_u128(debt_u as u128)
            .mul_u128(p_14 as u128)?
            .mul_u128((SCALAR_7 as u128) * (SCALAR_7 as u128))?;
        let (q, r) = num.div_rem(U256Limbs::from_u128(l_7 as u128))?;
        let mut term = q.to_u128()?;
        if r != U256Limbs::ZERO {
            term = term.checked_add(1)?;
        }
        eff_debt_sum = eff_debt_sum.checked_add(term)?;
    }

    if eff_debt_sum == 0 {
        return Some(i128::MAX);
    }
    // eff_col_sum is scaled by 1e28; eff_debt_sum is scaled by 1e28 / 1?
    // Wait: col_u(1e7)*p(1e14)*c(1e7) = 1e28.
    // debt_u(1e7)*p(1e14)*1e7*1e7 / l(1e7) = 1e28!
    // So HF_7 = floor(eff_col_sum * SCALAR_7 / eff_debt_sum).
    let num = U256Limbs::from_u128(eff_col_sum).mul_u128(SCALAR_7 as u128)?;
    let (q, _) = num.div_rem(U256Limbs::from_u128(eff_debt_sum))?;
    let val = q.to_u128()?;
    i128::try_from(val).ok()
}

/// Stage 1: Exact USDC repayment needed to reach `target_hf_7`, capped by `reserve_usdc`.
/// `repay_u = ceil(debt_u - floor((col_u * p_col * c_factor * l_factor) / (target_hf_7 * p_debt * SCALAR_7)))`.
#[allow(clippy::too_many_arguments)]
pub fn compute_stage1_repay(
    col_u: i128,
    p_col_14: i128,
    c_factor_7: i128,
    debt_u: i128,
    p_debt_14: i128,
    l_factor_7: i128,
    target_hf_7: i128,
    reserve_usdc: i128,
) -> Option<i128> {
    if target_hf_7 <= 0 || reserve_usdc < 0 || p_debt_14 <= 0 || l_factor_7 <= 0 {
        return None;
    }
    let num = U256Limbs::from_u128(col_u as u128)
        .mul_u128(p_col_14 as u128)?
        .mul_u128(c_factor_7 as u128)?
        .mul_u128(l_factor_7 as u128)?;
    let den = U256Limbs::from_u128(target_hf_7 as u128)
        .mul_u128(p_debt_14 as u128)?
        .mul_u128(SCALAR_7 as u128)?;
    let (q, _) = num.div_rem(den)?;
    let target_debt_u = i128::try_from(q.to_u128()?).ok()?;
    if debt_u <= target_debt_u {
        return Some(0);
    }
    let needed = debt_u.checked_sub(target_debt_u)?;
    Some(needed.min(reserve_usdc))
}

/// Stage 2: Collateral units to sell (ceil) to restore `target_hf_7` under `est_cost_bps`,
/// plus strict swap `min_out` under `max_cost_bps`.
/// Returns `(sell_col_u, min_out_u, expected_out_u)`.
#[allow(clippy::too_many_arguments)]
pub fn compute_stage2_swap(
    col_u: i128,
    p_col_14: i128,
    c_factor_7: i128,
    debt_u: i128,
    p_debt_14: i128,
    l_factor_7: i128,
    target_hf_7: i128,
    est_cost_bps: i128,
    max_cost_bps: i128,
) -> Option<(i128, i128, i128)> {
    if !(0..BPS_DENOM).contains(&est_cost_bps)
        || !(0..BPS_DENOM).contains(&max_cost_bps)
        || target_hf_7 <= 0
    {
        return None;
    }
    // Compare target_hf * debt_eff - col_eff:
    // Both scaled at 1e28:
    // term_debt = target_hf_7 * debt_u * p_debt_14 * SCALAR_7
    // term_col  = col_u * p_col_14 * c_factor_7 * l_factor_7
    let term_debt = U256Limbs::from_u128(target_hf_7 as u128)
        .mul_u128(debt_u as u128)?
        .mul_u128(p_debt_14 as u128)?
        .mul_u128(SCALAR_7 as u128)?;
    let term_col = U256Limbs::from_u128(col_u as u128)
        .mul_u128(p_col_14 as u128)?
        .mul_u128(c_factor_7 as u128)?
        .mul_u128(l_factor_7 as u128)?;

    if term_debt.cmp_val(term_col) != core::cmp::Ordering::Greater {
        return Some((0, 0, 0));
    }
    let gap = term_debt.sub(term_col);

    // Effective multiplier per 1 unit of collateral sold:
    // denom_factor_14 = target_hf_7 * (BPS_DENOM - est_cost_bps) * (SCALAR_7 / BPS_DENOM * ...):
    // Keep exact scale SCALAR_7 * SCALAR_7 * BPS_DENOM (= 1e18):
    // lhs = target_hf_7 * (BPS_DENOM - est_cost_bps) * (SCALAR_7 / BPS_DENOM)? No, multiply gap by BPS_DENOM!
    // sell_usd_scaled:
    // lhs_18 = target_hf_7 * (BPS_DENOM - est_cost_bps) * SCALAR_7   (scale 1e7 * 1e4 * 1e7 = 1e18)
    // rhs_18 = c_factor_7 * l_factor_7 * BPS_DENOM                   (scale 1e7 * 1e7 * 1e4 = 1e18)
    let lhs_18 = (target_hf_7 as u128)
        .checked_mul((BPS_DENOM - est_cost_bps) as u128)?
        .checked_mul(SCALAR_7 as u128)?;
    let rhs_18 = (c_factor_7 as u128)
        .checked_mul(l_factor_7 as u128)?
        .checked_mul(BPS_DENOM as u128)?;
    if lhs_18 <= rhs_18 {
        return None;
    }
    let slope_18 = lhs_18 - rhs_18;

    // sell_col_u = ceil( (gap * BPS_DENOM) / (p_col_14 * slope_18) )
    // Check scales:
    // gap scale = 1e7 * 1e7 * 1e14 * 1e7 = 1e35.
    // gap * BPS_DENOM -> scale 1e39; divided by p_col_14 * slope_18 (1e32) -> scale 1e7!
    let num = gap.mul_u128(BPS_DENOM as u128)?;
    let den = U256Limbs::from_u128(p_col_14 as u128).mul_u128(slope_18)?;
    let (q, r) = num.div_rem(den)?;
    let mut sell_col_u_128 = q.to_u128()?;
    if r != U256Limbs::ZERO {
        sell_col_u_128 = sell_col_u_128.checked_add(1)?;
    }
    let sell_col_u = i128::try_from(sell_col_u_128).ok()?;

    // min_out_u = floor(sell_col_u * p_col_14 * (BPS_DENOM - max_cost_bps) / (p_debt_14 * BPS_DENOM))
    let min_num = U256Limbs::from_u128(sell_col_u as u128)
        .mul_u128(p_col_14 as u128)?
        .mul_u128((BPS_DENOM - max_cost_bps) as u128)?;
    let out_den = U256Limbs::from_u128(p_debt_14 as u128).mul_u128(BPS_DENOM as u128)?;
    let (min_q, _) = min_num.div_rem(out_den)?;
    let min_out_u = i128::try_from(min_q.to_u128()?).ok()?;

    let exp_num = U256Limbs::from_u128(sell_col_u as u128)
        .mul_u128(p_col_14 as u128)?
        .mul_u128((BPS_DENOM - est_cost_bps) as u128)?;
    let (exp_q, _) = exp_num.div_rem(out_den)?;
    let exp_out_u = i128::try_from(exp_q.to_u128()?).ok()?;

    Some((sell_col_u, min_out_u, exp_out_u))
}

/// Checks whether two 14-decimal prices agree within `max_dev_bps`:
/// `|p_a - p_b| * 10_000 <= max_dev_bps * min(p_a, p_b)`.
pub fn check_oracle_band(p_a: i128, p_b: i128, max_dev_bps: i128) -> bool {
    if p_a <= 0 || p_b <= 0 || max_dev_bps < 0 {
        return false;
    }
    let diff = (p_a - p_b).abs();
    let min_p = p_a.min(p_b);
    let Some(lhs) = (diff as u128).checked_mul(BPS_DENOM as u128) else {
        return false;
    };
    let Some(rhs) = (max_dev_bps as u128).checked_mul(min_p as u128) else {
        return false;
    };
    lhs <= rhs
}
