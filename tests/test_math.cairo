use private_vaults::math::{assets_to_shares, bps_of_up, management_fee_shares, mul_div_down};

#[test]
fn test_bps_of_up_rounds_in_favour_of_the_vault() {
    assert_eq!(bps_of_up(10_000, 50), 50);
    assert_eq!(bps_of_up(1, 50), 1);
    assert_eq!(bps_of_up(0, 50), 0);
    assert_eq!(bps_of_up(10_000, 0), 0);
}

#[test]
fn test_assets_to_shares_uses_virtual_offset() {
    // Empty vault: one base unit buys 1,000 shares.
    assert_eq!(assets_to_shares(1, 0, 0), 1_000);
    // Shares are rounded down.
    assert_eq!(assets_to_shares(1, 2, 0), 333);
}

#[test]
fn test_management_fee_shares_is_linear_in_time() {
    let supply = 1_000_000_000;
    let year = 31_536_000;
    assert_eq!(management_fee_shares(supply, 200, year), 20_000_000);
    assert_eq!(management_fee_shares(supply, 200, year / 2), 10_000_000);
    assert_eq!(management_fee_shares(0, 200, year), 0);
    assert_eq!(management_fee_shares(supply, 0, year), 0);
}

#[test]
fn test_mul_div_down_handles_wide_products() {
    let max: u256 = core::num::traits::Bounded::MAX;
    assert_eq!(mul_div_down(max, max, max), max);
}
