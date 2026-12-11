use kyroos_common::math::{
    b_tokens_burned_ceil, check_oracle_band, compute_health_factor_7, compute_stage1_repay,
    compute_stage2_swap, d_tokens_burned_floor, underlying_collateral_floor, underlying_debt_ceil,
    SCALAR_12,
};
use serde::Deserialize;
use std::fs;
use std::path::PathBuf;

#[derive(Deserialize)]
struct VectorsFile {
    #[serde(rename = "blendParams")]
    blend_params: BlendParams,
    #[serde(rename = "healthVectors")]
    health_vectors: HealthVectors,
    #[serde(rename = "oracleVectors")]
    oracle_vectors: OracleVectors,
}

#[derive(Deserialize)]
struct BlendParams {
    c_factor_7: String,
    l_factor_7: String,
    b_rate_12: String,
    d_rate_12: String,
    p_usdc_14: String,
}

#[derive(Deserialize)]
struct HealthVectors {
    #[serde(rename = "V1_healthy_hf")]
    v1: V1Vector,
    #[serde(rename = "V2_stage1_reserve_repay")]
    v2: V2Vector,
    #[serde(rename = "V3_hybrid_reserve_plus_swap")]
    v3: V3Vector,
}

#[derive(Deserialize)]
struct V1Vector {
    col_bt_7: String,
    debt_dt_7: String,
    p_col_14: String,
    p_debt_14: String,
    expected_col_u_7: String,
    expected_debt_u_7: String,
    expected_hf_7: String,
}

#[derive(Deserialize)]
struct V2Vector {
    col_bt_7: String,
    debt_dt_7: String,
    p_col_14: String,
    p_debt_14: String,
    target_hf_7: String,
    reserve_usdc_7: String,
    expected_hf_before_7: String,
    expected_repay_usdc_7: String,
    expected_d_burned_7: String,
    expected_hf_after_7: String,
}

#[derive(Deserialize)]
struct V3Vector {
    col_bt_7: String,
    debt_dt_7: String,
    p_col_14: String,
    p_debt_14: String,
    target_hf_7: String,
    reserve_usdc_7: String,
    max_cost_bps: String,
    est_cost_bps: String,
    expected_mid_hf_7: String,
    expected_sell_xlm_7: String,
    expected_min_out_7: String,
    expected_actual_out_7: String,
    expected_hf_after_7: String,
}

#[derive(Deserialize)]
struct OracleVectors {
    #[serde(rename = "O1_within_band")]
    o1: OracleVec,
    #[serde(rename = "O2_divergent_217bps")]
    o2: OracleVec,
    #[serde(rename = "O3_reflector_stale_601s")]
    o3: OracleVec,
    #[serde(rename = "O4_yieldblox_100x_spike")]
    o4: OracleVec,
}

#[derive(Deserialize)]
struct OracleVec {
    max_age_secs: String,
    max_dev_bps: String,
    now_secs: String,
    p_ref_14: String,
    ts_ref: String,
    p_red_14: String,
    ts_red: String,
    expected_ok: bool,
    expected_p_min_14: Option<String>,
    expected_p_max_14: Option<String>,
}

fn p(s: &str) -> i128 {
    s.parse::<i128>().unwrap()
}

fn load_vectors() -> VectorsFile {
    let mut path = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    path.pop();
    path.pop();
    path.push("packages/math-vectors/vectors.json");
    let raw = fs::read_to_string(path).unwrap();
    serde_json::from_str(&raw).unwrap()
}

#[test]
fn golden_vectors_v1_v2_v3_and_o1_o4_match_bit_for_bit() {
    let f = load_vectors();
    let c = p(&f.blend_params.c_factor_7);
    let l = p(&f.blend_params.l_factor_7);
    let b_rate = p(&f.blend_params.b_rate_12);
    let d_rate = p(&f.blend_params.d_rate_12);
    let _p_usdc = p(&f.blend_params.p_usdc_14);

    // V1
    let v1 = &f.health_vectors.v1;
    let col_u = underlying_collateral_floor(p(&v1.col_bt_7), b_rate).unwrap();
    let debt_u = underlying_debt_ceil(p(&v1.debt_dt_7), d_rate).unwrap();
    let hf_1 =
        compute_health_factor_7(col_u, p(&v1.p_col_14), c, debt_u, p(&v1.p_debt_14), l).unwrap();
    assert_eq!(col_u, p(&v1.expected_col_u_7));
    assert_eq!(debt_u, p(&v1.expected_debt_u_7));
    assert_eq!(hf_1, p(&v1.expected_hf_7));

    // V2
    let v2 = &f.health_vectors.v2;
    let col_u2 = underlying_collateral_floor(p(&v2.col_bt_7), b_rate).unwrap();
    let debt_u2 = underlying_debt_ceil(p(&v2.debt_dt_7), d_rate).unwrap();
    let hf_before =
        compute_health_factor_7(col_u2, p(&v2.p_col_14), c, debt_u2, p(&v2.p_debt_14), l).unwrap();
    assert_eq!(hf_before, p(&v2.expected_hf_before_7));

    let repay_2 = compute_stage1_repay(
        col_u2,
        p(&v2.p_col_14),
        c,
        debt_u2,
        p(&v2.p_debt_14),
        l,
        p(&v2.target_hf_7),
        p(&v2.reserve_usdc_7),
    )
    .unwrap();
    assert_eq!(repay_2, p(&v2.expected_repay_usdc_7));

    let d_burned_2 = d_tokens_burned_floor(repay_2, d_rate).unwrap();
    assert_eq!(d_burned_2, p(&v2.expected_d_burned_7));

    let debt_u_after_2 = underlying_debt_ceil(p(&v2.debt_dt_7) - d_burned_2, d_rate).unwrap();
    let hf_after_2 = compute_health_factor_7(
        col_u2,
        p(&v2.p_col_14),
        c,
        debt_u_after_2,
        p(&v2.p_debt_14),
        l,
    )
    .unwrap();
    assert_eq!(hf_after_2, p(&v2.expected_hf_after_7));

    // V3
    let v3 = &f.health_vectors.v3;
    let col_u3 = underlying_collateral_floor(p(&v3.col_bt_7), b_rate).unwrap();
    let debt_u3 = underlying_debt_ceil(p(&v3.debt_dt_7), d_rate).unwrap();
    let repay_s1 = compute_stage1_repay(
        col_u3,
        p(&v3.p_col_14),
        c,
        debt_u3,
        p(&v3.p_debt_14),
        l,
        p(&v3.target_hf_7),
        p(&v3.reserve_usdc_7),
    )
    .unwrap();
    let d_burned_s1 = d_tokens_burned_floor(repay_s1, d_rate).unwrap();
    let debt_dt_mid = p(&v3.debt_dt_7) - d_burned_s1;
    let debt_u_mid = underlying_debt_ceil(debt_dt_mid, d_rate).unwrap();
    let mid_hf =
        compute_health_factor_7(col_u3, p(&v3.p_col_14), c, debt_u_mid, p(&v3.p_debt_14), l)
            .unwrap();
    assert_eq!(mid_hf, p(&v3.expected_mid_hf_7));

    let (sell_xlm_u, min_out_u, actual_out_u) = compute_stage2_swap(
        col_u3,
        p(&v3.p_col_14),
        c,
        debt_u_mid,
        p(&v3.p_debt_14),
        l,
        p(&v3.target_hf_7),
        p(&v3.est_cost_bps),
        p(&v3.max_cost_bps),
    )
    .unwrap();
    assert_eq!(sell_xlm_u, p(&v3.expected_sell_xlm_7));
    assert_eq!(min_out_u, p(&v3.expected_min_out_7));
    assert_eq!(actual_out_u, p(&v3.expected_actual_out_7));

    let b_burned = b_tokens_burned_ceil(sell_xlm_u, b_rate).unwrap();
    let col_u_after_3 = underlying_collateral_floor(p(&v3.col_bt_7) - b_burned, b_rate).unwrap();
    let d_burned_s2 = d_tokens_burned_floor(actual_out_u, d_rate).unwrap();
    let debt_u_after_3 = underlying_debt_ceil(debt_dt_mid - d_burned_s2, d_rate).unwrap();
    let hf_after_3 = compute_health_factor_7(
        col_u_after_3,
        p(&v3.p_col_14),
        c,
        debt_u_after_3,
        p(&v3.p_debt_14),
        l,
    )
    .unwrap();
    assert_eq!(hf_after_3, p(&v3.expected_hf_after_7));
    let _ = SCALAR_12;

    // O1 - O4
    for ov in [
        &f.oracle_vectors.o1,
        &f.oracle_vectors.o2,
        &f.oracle_vectors.o3,
        &f.oracle_vectors.o4,
    ] {
        let now = ov.now_secs.parse::<u64>().unwrap();
        let max_age = ov.max_age_secs.parse::<u64>().unwrap();
        let ts_ref = ov.ts_ref.parse::<u64>().unwrap();
        let ts_red = ov.ts_red.parse::<u64>().unwrap();
        let fresh = now.saturating_sub(ts_ref) <= max_age && now.saturating_sub(ts_red) <= max_age;
        let band_ok = check_oracle_band(p(&ov.p_ref_14), p(&ov.p_red_14), p(&ov.max_dev_bps));
        assert_eq!(fresh && band_ok, ov.expected_ok);
        if ov.expected_ok {
            assert_eq!(
                p(&ov.p_ref_14).min(p(&ov.p_red_14)),
                p(ov.expected_p_min_14.as_ref().unwrap())
            );
            assert_eq!(
                p(&ov.p_ref_14).max(p(&ov.p_red_14)),
                p(ov.expected_p_max_14.as_ref().unwrap())
            );
        }
    }
}
