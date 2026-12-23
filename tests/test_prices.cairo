//! Pragma prices: freshness, sources and conversions.

use private_vaults::interfaces::private_vault::IPrivateVaultDispatcherTrait;
use private_vaults::mocks::pragma::{IMockPragmaDispatcher, IMockPragmaDispatcherTrait};
use private_vaults::prices::less_bps;
use crate::utils::{EnvTrait, ONE_ETH, ONE_USDC, price, setup};

#[test]
fn test_quotes_across_decimals() {
    let env = setup();
    assert_eq!(env.vault().quote(env.weth, ONE_ETH), 3_000 * ONE_USDC);
    assert_eq!(env.vault().quote(env.strk, 2 * ONE_ETH), ONE_USDC);
    assert_eq!(env.vault().quote(env.usdc, ONE_USDC), ONE_USDC);
}

#[test]
#[should_panic(expected: 'Prices: stale price')]
fn test_stale_price_refused() {
    let env = setup();
    snforge_std::start_cheat_block_timestamp_global(starknet::get_block_timestamp() + 3_601);
    env.vault().quote(env.weth, ONE_ETH);
}

#[test]
#[should_panic(expected: 'Prices: too few sources')]
fn test_thin_price_refused() {
    let env = setup();
    let mut response = price(300_000_000_000);
    response.num_sources_aggregated = 2;
    IMockPragmaDispatcher { contract_address: env.pragma }.set_response('ETH/USD', response);
    env.vault().quote(env.weth, ONE_ETH);
}

#[test]
#[should_panic(expected: 'Prices: zero price')]
fn test_zero_price_refused() {
    let env = setup();
    env.set_eth_price(0);
    env.vault().quote(env.weth, ONE_ETH);
}

#[test]
#[should_panic(expected: 'Vault: token not allowed')]
fn test_quote_only_tracked_tokens() {
    let env = setup();
    let other = crate::utils::deploy_token("Other", "OTH", 18);
    env.vault().quote(other, ONE_ETH);
}

#[test]
fn test_less_bps() {
    assert_eq!(less_bps(10_000, 100), 9_900);
    assert_eq!(less_bps(1, 0), 1);
    assert_eq!(less_bps(99, 100), 98);
}
