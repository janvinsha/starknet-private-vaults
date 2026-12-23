/// A DEX router for tests: swaps at Pragma's price less a haircut, minting what it pays out.
#[starknet::interface]
pub trait IMockDex<TState> {
    fn swap(
        ref self: TState,
        token_in: starknet::ContractAddress,
        token_out: starknet::ContractAddress,
        amount_in: u256,
        min_out: u256,
    ) -> u256;
    fn set_haircut_bps(ref self: TState, haircut_bps: u16);
}

#[starknet::contract]
pub mod MockDex {
    use openzeppelin_interfaces::erc20::{
        IERC20Dispatcher, IERC20DispatcherTrait, IERC20MetadataDispatcher,
        IERC20MetadataDispatcherTrait,
    };
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_caller_address, get_contract_address};
    use crate::mocks::erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
    use crate::prices::{Feed, OracleConfig, TokenFeed, less_bps, quote};

    #[storage]
    struct Storage {
        oracle: OracleConfig,
        feeds: Map<ContractAddress, Feed>,
        haircut_bps: u16,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState, oracle: OracleConfig, feeds: Span<TokenFeed>, haircut_bps: u16,
    ) {
        self.oracle.write(oracle);
        for entry in feeds {
            let decimals = IERC20MetadataDispatcher { contract_address: *entry.token }.decimals();
            self
                .feeds
                .write(*entry.token, Feed { pair_id: *entry.pair_id, token_decimals: decimals });
        }
        self.haircut_bps.write(haircut_bps);
    }

    #[abi(embed_v0)]
    impl DexImpl of super::IMockDex<ContractState> {
        fn swap(
            ref self: ContractState,
            token_in: ContractAddress,
            token_out: ContractAddress,
            amount_in: u256,
            min_out: u256,
        ) -> u256 {
            let caller = get_caller_address();
            IERC20Dispatcher { contract_address: token_in }
                .transfer_from(caller, get_contract_address(), amount_in);
            let fair = quote(
                self.oracle.read(),
                self.feeds.read(token_in),
                amount_in,
                self.feeds.read(token_out),
            );
            let out = less_bps(fair, self.haircut_bps.read());
            assert(out >= min_out, 'Dex: below min out');
            IMockERC20Dispatcher { contract_address: token_out }.mint(caller, out);
            out
        }

        fn set_haircut_bps(ref self: ContractState, haircut_bps: u16) {
            self.haircut_bps.write(haircut_bps);
        }
    }
}
