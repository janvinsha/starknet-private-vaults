//! Checks a vault's trade at the moment it happens.
//!
//! A vault trades from a fresh shadow account (see `private_vault.cairo`). The vault only signs a
//! trade whose shadow calls open with `begin` and close with `end`, so every trade runs between
//! the two: `begin` records the shadow's balances, and `end` checks, with live Pragma prices, that
//! the shadow sold everything it was given and got back at least the leader's minimum and at
//! least the oracle value less the guard's slippage limit. A trade that fails either check reverts
//! whole, and the sold token goes back to the vault's notes untouched.
//!
//! The guard is shared by every vault and takes no vault address, so using it reveals nothing
//! about which vault is trading.

use starknet::ContractAddress;
use crate::prices::{Feed, OracleConfig};

#[starknet::interface]
pub trait ITradeGuard<TState> {
    /// Records the caller's balances of both tokens before a trade.
    fn begin(ref self: TState, token_in: ContractAddress, token_out: ContractAddress);
    /// Checks the trade the caller made since `begin`, then clears it.
    fn end(ref self: TState, min_out: u256);
    fn oracle(self: @TState) -> OracleConfig;
    fn feed(self: @TState, token: ContractAddress) -> Feed;
    fn max_slippage_bps(self: @TState) -> u16;
    /// Oracle value of `amount_in` of `token_in` in `token_out`, less the guard's slippage limit:
    /// the least a trade may return.
    fn min_fair_out(
        self: @TState, token_in: ContractAddress, amount_in: u256, token_out: ContractAddress,
    ) -> u256;
}

#[starknet::contract]
pub mod TradeGuard {
    use core::num::traits::Zero;
    use openzeppelin_interfaces::erc20::{
        IERC20Dispatcher, IERC20DispatcherTrait, IERC20MetadataDispatcher,
        IERC20MetadataDispatcherTrait,
    };
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_caller_address};
    use crate::constants::MAX_SLIPPAGE_BPS;
    use crate::prices::{Feed, OracleConfig, TokenFeed, assert_valid_config, less_bps, quote};
    use super::ITradeGuard;

    pub mod Errors {
        pub const NO_FEED: felt252 = 'Guard: token has no feed';
        pub const SAME_TOKEN: felt252 = 'Guard: same token';
        pub const ALREADY_OPEN: felt252 = 'Guard: trade already open';
        pub const NOT_OPEN: felt252 = 'Guard: no open trade';
        pub const LEFTOVER: felt252 = 'Guard: token in not all sold';
        pub const BELOW_MIN: felt252 = 'Guard: below min out';
        pub const BELOW_FAIR: felt252 = 'Guard: below oracle price';
        pub const BAD_SLIPPAGE: felt252 = 'Guard: slippage out of range';
        pub const DUPLICATE: felt252 = 'Guard: duplicate token';
    }

    #[derive(Copy, Drop, Serde, starknet::Store)]
    struct OpenTrade {
        token_in: ContractAddress,
        token_out: ContractAddress,
        in_before: u256,
        out_before: u256,
    }

    #[storage]
    struct Storage {
        oracle: OracleConfig,
        feeds: Map<ContractAddress, Feed>,
        max_slippage_bps: u16,
        open: Map<ContractAddress, OpenTrade>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        TradeChecked: TradeChecked,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct TradeChecked {
        #[key]
        pub trader: ContractAddress,
        pub token_in: ContractAddress,
        pub token_out: ContractAddress,
        pub amount_in: u256,
        pub amount_out: u256,
        pub min_fair_out: u256,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        oracle: OracleConfig,
        feeds: Span<TokenFeed>,
        max_slippage_bps: u16,
    ) {
        assert_valid_config(oracle);
        assert(max_slippage_bps != 0 && max_slippage_bps <= MAX_SLIPPAGE_BPS, Errors::BAD_SLIPPAGE);
        self.oracle.write(oracle);
        self.max_slippage_bps.write(max_slippage_bps);
        for entry in feeds {
            assert((*entry.token).is_non_zero() && *entry.pair_id != 0, Errors::NO_FEED);
            assert(self.feeds.read(*entry.token).pair_id == 0, Errors::DUPLICATE);
            let decimals = IERC20MetadataDispatcher { contract_address: *entry.token }.decimals();
            self
                .feeds
                .write(*entry.token, Feed { pair_id: *entry.pair_id, token_decimals: decimals });
        }
    }

    #[abi(embed_v0)]
    impl TradeGuardImpl of ITradeGuard<ContractState> {
        fn begin(ref self: ContractState, token_in: ContractAddress, token_out: ContractAddress) {
            assert(token_in != token_out, Errors::SAME_TOKEN);
            assert(self.feeds.read(token_in).pair_id != 0, Errors::NO_FEED);
            assert(self.feeds.read(token_out).pair_id != 0, Errors::NO_FEED);
            let trader = get_caller_address();
            assert(self.open.read(trader).token_in.is_zero(), Errors::ALREADY_OPEN);
            let in_before = IERC20Dispatcher { contract_address: token_in }.balance_of(trader);
            let out_before = IERC20Dispatcher { contract_address: token_out }.balance_of(trader);
            self.open.write(trader, OpenTrade { token_in, token_out, in_before, out_before });
        }

        fn end(ref self: ContractState, min_out: u256) {
            let trader = get_caller_address();
            let trade = self.open.read(trader);
            assert(trade.token_in.is_non_zero(), Errors::NOT_OPEN);
            self
                .open
                .write(
                    trader,
                    OpenTrade {
                        token_in: Zero::zero(),
                        token_out: Zero::zero(),
                        in_before: 0,
                        out_before: 0,
                    },
                );

            // A shadow account is fresh, so it must sell all it was given: anything left behind
            // could never be collected back into the vault's notes.
            let in_after = IERC20Dispatcher { contract_address: trade.token_in }.balance_of(trader);
            assert(in_after.is_zero(), Errors::LEFTOVER);
            let out_after = IERC20Dispatcher { contract_address: trade.token_out }
                .balance_of(trader);
            let amount_out = if out_after > trade.out_before {
                out_after - trade.out_before
            } else {
                0
            };
            assert(amount_out >= min_out, Errors::BELOW_MIN);
            let min_fair_out = self.min_fair_out(trade.token_in, trade.in_before, trade.token_out);
            assert(amount_out >= min_fair_out, Errors::BELOW_FAIR);
            self
                .emit(
                    TradeChecked {
                        trader,
                        token_in: trade.token_in,
                        token_out: trade.token_out,
                        amount_in: trade.in_before,
                        amount_out,
                        min_fair_out,
                    },
                );
        }

        fn oracle(self: @ContractState) -> OracleConfig {
            self.oracle.read()
        }

        fn feed(self: @ContractState, token: ContractAddress) -> Feed {
            self.feeds.read(token)
        }

        fn max_slippage_bps(self: @ContractState) -> u16 {
            self.max_slippage_bps.read()
        }

        fn min_fair_out(
            self: @ContractState,
            token_in: ContractAddress,
            amount_in: u256,
            token_out: ContractAddress,
        ) -> u256 {
            let fair = quote(
                self.oracle.read(),
                self.feeds.read(token_in),
                amount_in,
                self.feeds.read(token_out),
            );
            less_bps(fair, self.max_slippage_bps.read())
        }
    }
}
