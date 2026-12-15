#[starknet::interface]
pub trait IMockSwapAdapter<TState> {
    /// Makes every swap return `haircut_bps` less than the oracle price.
    fn set_haircut_bps(ref self: TState, haircut_bps: u16);
}

/// A swap venue that fills at the oracle price less a configurable haircut, paying out of its
/// own balance. It ignores `min_amount_out` on purpose so tests exercise the vault's own checks.
#[starknet::contract]
pub mod MockSwapAdapter {
    use openzeppelin_interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
    use starknet::{ContractAddress, get_caller_address, get_contract_address};
    use crate::constants::BPS_DENOMINATOR;
    use crate::interfaces::price_oracle::{IPriceOracleDispatcher, IPriceOracleDispatcherTrait};
    use crate::interfaces::swap_adapter::ISwapAdapter;
    use crate::math;

    #[storage]
    struct Storage {
        price_oracle: ContractAddress,
        haircut_bps: u16,
    }

    #[constructor]
    fn constructor(ref self: ContractState, price_oracle: ContractAddress) {
        self.price_oracle.write(price_oracle);
    }

    #[abi(embed_v0)]
    impl SwapAdapterImpl of ISwapAdapter<ContractState> {
        fn swap(
            ref self: ContractState,
            token_in: ContractAddress,
            token_out: ContractAddress,
            amount_in: u256,
            min_amount_out: u256,
            recipient: ContractAddress,
            route: Span<felt252>,
        ) -> u256 {
            let fair_out = IPriceOracleDispatcher { contract_address: self.price_oracle.read() }
                .quote(token_in, amount_in, token_out);
            let haircut_bps: u256 = self.haircut_bps.read().into();
            let amount_out = math::mul_div_down(
                fair_out, BPS_DENOMINATOR - haircut_bps, BPS_DENOMINATOR,
            );

            let pulled = IERC20Dispatcher { contract_address: token_in }
                .transfer_from(get_caller_address(), get_contract_address(), amount_in);
            assert(pulled, 'Adapter: pull failed');
            let sent = IERC20Dispatcher { contract_address: token_out }
                .transfer(recipient, amount_out);
            assert(sent, 'Adapter: payout failed');
            amount_out
        }
    }

    #[abi(embed_v0)]
    impl MockSwapAdapterImpl of super::IMockSwapAdapter<ContractState> {
        fn set_haircut_bps(ref self: ContractState, haircut_bps: u16) {
            self.haircut_bps.write(haircut_bps);
        }
    }
}
