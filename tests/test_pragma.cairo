use private_vaults::interfaces::pragma::PragmaPricesResponse;
use private_vaults::interfaces::price_oracle::{IPriceOracleDispatcher, IPriceOracleDispatcherTrait};
use private_vaults::mocks::pragma::{IMockPragmaDispatcher, IMockPragmaDispatcherTrait};
use private_vaults::oracles::pragma::{
    IPragmaOracleAdapterAdminDispatcher, IPragmaOracleAdapterAdminDispatcherTrait, PragmaFeed,
};
use snforge_std::{start_cheat_block_timestamp_global, start_cheat_caller_address};
use starknet::ContractAddress;
use crate::utils::{ONE_ETH, ONE_USDC, deploy, owner};

fn token(name: felt252) -> ContractAddress {
    name.try_into().unwrap()
}

fn response(price: u128, updated: u64, sources: u32) -> PragmaPricesResponse {
    PragmaPricesResponse {
        price,
        decimals: 8,
        last_updated_timestamp: updated,
        num_sources_aggregated: sources,
        expiration_timestamp: Option::None,
    }
}

fn setup() -> (ContractAddress, ContractAddress) {
    start_cheat_block_timestamp_global(10_000);
    let pragma = deploy("MockPragma", array![]);
    let mut calldata = array![];
    owner().serialize(ref calldata);
    pragma.serialize(ref calldata);
    600_u64.serialize(ref calldata);
    3_u32.serialize(ref calldata);
    let adapter = deploy("PragmaOracleAdapter", calldata);
    let mock = IMockPragmaDispatcher { contract_address: pragma };
    mock.set_response('ETH/USD', response(300_000_000_000, 10_000, 5));
    mock.set_response('USDC/USD', response(100_000_000, 10_000, 5));
    start_cheat_caller_address(adapter, owner());
    let admin = IPragmaOracleAdapterAdminDispatcher { contract_address: adapter };
    admin.set_feed(token('WETH'), PragmaFeed { pair_id: 'ETH/USD', token_decimals: 18 });
    admin.set_feed(token('USDC'), PragmaFeed { pair_id: 'USDC/USD', token_decimals: 6 });
    (adapter, pragma)
}

#[test]
fn test_quote_converts_through_usd() {
    let (adapter, _) = setup();
    let oracle = IPriceOracleDispatcher { contract_address: adapter };
    assert_eq!(oracle.quote(token('WETH'), ONE_ETH, token('USDC')), 3_000 * ONE_USDC);
    assert_eq!(oracle.quote(token('USDC'), 3_000 * ONE_USDC, token('WETH')), ONE_ETH);
}

#[test]
#[should_panic(expected: 'Pragma: stale price')]
fn test_stale_price_rejected() {
    let (adapter, pragma) = setup();
    IMockPragmaDispatcher { contract_address: pragma }
        .set_response('ETH/USD', response(300_000_000_000, 9_000, 5));
    IPriceOracleDispatcher { contract_address: adapter }.quote(token('WETH'), 1, token('USDC'));
}

#[test]
#[should_panic(expected: 'Pragma: too few sources')]
fn test_thin_feed_rejected() {
    let (adapter, pragma) = setup();
    IMockPragmaDispatcher { contract_address: pragma }
        .set_response('ETH/USD', response(300_000_000_000, 10_000, 2));
    IPriceOracleDispatcher { contract_address: adapter }.quote(token('WETH'), 1, token('USDC'));
}

#[test]
#[should_panic(expected: 'Pragma: no feed for token')]
fn test_unknown_token_rejected() {
    let (adapter, _) = setup();
    IPriceOracleDispatcher { contract_address: adapter }.quote(token('STRK'), 1, token('USDC'));
}
