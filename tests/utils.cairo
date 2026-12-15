use openzeppelin_interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use private_vaults::interfaces::vault::{
    ICopyTradingVaultDispatcher, ICopyTradingVaultDispatcherTrait, IVaultAdminDispatcher,
    IVaultAdminDispatcherTrait, IVaultTradingDispatcher, IVaultTradingDispatcherTrait,
};
use private_vaults::mocks::erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
use private_vaults::mocks::price_oracle::{
    IMockPriceOracleDispatcher, IMockPriceOracleDispatcherTrait,
};
use private_vaults::mocks::swap_adapter::{
    IMockSwapAdapterDispatcher, IMockSwapAdapterDispatcherTrait,
};
use private_vaults::types::{FeeConfig, TokenAmount};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, declare, start_cheat_caller_address,
    stop_cheat_caller_address,
};
use starknet::{ContractAddress, SyscallResultTrait};

pub const ONE_USDC: u256 = 1_000_000;
pub const ONE_ETH: u256 = 1_000_000_000_000_000_000;

// Mock oracle prices: USD value of one base unit, scaled by 1e30.
pub const USDC_PRICE: u256 = 1_000_000_000_000_000_000_000_000; // $1, 6 decimals
pub const WETH_PRICE: u256 = 3_000_000_000_000_000; // $3,000, 18 decimals
pub const STRK_PRICE: u256 = 500_000_000_000; // $0.50, 18 decimals

pub const MAX_SLIPPAGE_BPS: u16 = 100;
pub const ADAPTER_LIQUIDITY: u256 = 1_000_000_000_000_000_000_000_000_000_000;

pub fn owner() -> ContractAddress {
    'OWNER'.try_into().unwrap()
}

pub fn leader() -> ContractAddress {
    'LEADER'.try_into().unwrap()
}

pub fn treasury() -> ContractAddress {
    'TREASURY'.try_into().unwrap()
}

pub fn alice() -> ContractAddress {
    'ALICE'.try_into().unwrap()
}

pub fn bob() -> ContractAddress {
    'BOB'.try_into().unwrap()
}

pub fn default_fees() -> FeeConfig {
    FeeConfig { entry_fee_bps: 50, exit_fee_bps: 50, management_fee_bps: 200 }
}

pub fn zero_fees() -> FeeConfig {
    FeeConfig { entry_fee_bps: 0, exit_fee_bps: 0, management_fee_bps: 0 }
}

/// A deployed vault with its tokens, oracle and swap venue.
#[derive(Copy, Drop)]
pub struct Env {
    pub vault: ContractAddress,
    pub usdc: ContractAddress,
    pub weth: ContractAddress,
    pub strk: ContractAddress,
    pub oracle: ContractAddress,
    pub adapter: ContractAddress,
}

pub fn setup() -> Env {
    setup_with_fees(default_fees())
}

/// Deploys a USDC-based vault that also tracks WETH and STRK.
pub fn setup_with_fees(fee_config: FeeConfig) -> Env {
    let usdc = deploy_token("USD Coin", "USDC", 6);
    let weth = deploy_token("Wrapped Ether", "WETH", 18);
    let strk = deploy_token("Starknet Token", "STRK", 18);

    let oracle = deploy("MockPriceOracle", array![]);
    let oracle_dispatcher = IMockPriceOracleDispatcher { contract_address: oracle };
    oracle_dispatcher.set_price(usdc, USDC_PRICE);
    oracle_dispatcher.set_price(weth, WETH_PRICE);
    oracle_dispatcher.set_price(strk, STRK_PRICE);

    let adapter = deploy("MockSwapAdapter", array![oracle.into()]);
    for token in array![usdc, weth, strk] {
        IMockERC20Dispatcher { contract_address: token }.mint(adapter, ADAPTER_LIQUIDITY);
    }

    let mut calldata = array![];
    let name: ByteArray = "Copy Vault USDC";
    let symbol: ByteArray = "cvUSDC";
    name.serialize(ref calldata);
    symbol.serialize(ref calldata);
    usdc.serialize(ref calldata);
    owner().serialize(ref calldata);
    leader().serialize(ref calldata);
    treasury().serialize(ref calldata);
    adapter.serialize(ref calldata);
    oracle.serialize(ref calldata);
    fee_config.serialize(ref calldata);
    MAX_SLIPPAGE_BPS.serialize(ref calldata);
    let vault = deploy("CopyTradingVault", calldata);

    let env = Env { vault, usdc, weth, strk, oracle, adapter };
    env.as_owner_add_token(weth);
    env.as_owner_add_token(strk);
    env
}

pub fn deploy_token(name: ByteArray, symbol: ByteArray, decimals: u8) -> ContractAddress {
    let mut calldata = array![];
    name.serialize(ref calldata);
    symbol.serialize(ref calldata);
    decimals.serialize(ref calldata);
    deploy("MockERC20", calldata)
}

pub fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let contract = declare(name).unwrap_syscall().contract_class();
    let (address, _) = contract.deploy(@calldata).unwrap_syscall();
    address
}

/// Absolute difference between `a` and `b`.
pub fn abs_diff(a: u256, b: u256) -> u256 {
    if a > b {
        a - b
    } else {
        b - a
    }
}

#[generate_trait]
pub impl EnvImpl of EnvTrait {
    fn vault(self: @Env) -> ICopyTradingVaultDispatcher {
        ICopyTradingVaultDispatcher { contract_address: *self.vault }
    }

    fn trading(self: @Env) -> IVaultTradingDispatcher {
        IVaultTradingDispatcher { contract_address: *self.vault }
    }

    fn admin(self: @Env) -> IVaultAdminDispatcher {
        IVaultAdminDispatcher { contract_address: *self.vault }
    }

    fn shares(self: @Env) -> IERC20Dispatcher {
        IERC20Dispatcher { contract_address: *self.vault }
    }

    fn balance_of(self: @Env, token: ContractAddress, account: ContractAddress) -> u256 {
        IERC20Dispatcher { contract_address: token }.balance_of(account)
    }

    fn set_price(self: @Env, token: ContractAddress, price: u256) {
        IMockPriceOracleDispatcher { contract_address: *self.oracle }.set_price(token, price);
    }

    fn set_haircut_bps(self: @Env, haircut_bps: u16) {
        IMockSwapAdapterDispatcher { contract_address: *self.adapter }.set_haircut_bps(haircut_bps);
    }

    /// Mints `assets` USDC to `depositor`, approves the vault and deposits.
    fn deposit_as(self: @Env, depositor: ContractAddress, assets: u256) -> u256 {
        self.fund_and_approve(depositor, assets);
        start_cheat_caller_address(*self.vault, depositor);
        let shares = self.vault().deposit(assets, depositor, 0);
        stop_cheat_caller_address(*self.vault);
        shares
    }

    fn fund_and_approve(self: @Env, depositor: ContractAddress, assets: u256) {
        IMockERC20Dispatcher { contract_address: *self.usdc }.mint(depositor, assets);
        start_cheat_caller_address(*self.usdc, depositor);
        IERC20Dispatcher { contract_address: *self.usdc }.approve(*self.vault, assets);
        stop_cheat_caller_address(*self.usdc);
    }

    fn redeem_as(self: @Env, holder: ContractAddress, shares: u256) -> Array<TokenAmount> {
        start_cheat_caller_address(*self.vault, holder);
        let payouts = self.vault().redeem(shares, holder);
        stop_cheat_caller_address(*self.vault);
        payouts
    }

    fn swap_as_leader(
        self: @Env,
        token_in: ContractAddress,
        token_out: ContractAddress,
        amount_in: u256,
        min_amount_out: u256,
    ) -> u256 {
        start_cheat_caller_address(*self.vault, leader());
        let amount_out = self
            .trading()
            .execute_swap(token_in, token_out, amount_in, min_amount_out, array![].span());
        stop_cheat_caller_address(*self.vault);
        amount_out
    }

    fn as_owner_add_token(self: @Env, token: ContractAddress) {
        start_cheat_caller_address(*self.vault, owner());
        self.admin().add_token(token);
        stop_cheat_caller_address(*self.vault);
    }

    fn as_owner_pause(self: @Env) {
        start_cheat_caller_address(*self.vault, owner());
        self.admin().pause();
        stop_cheat_caller_address(*self.vault);
    }

    fn as_owner_set_fee_config(self: @Env, fee_config: FeeConfig) {
        start_cheat_caller_address(*self.vault, owner());
        self.admin().set_fee_config(fee_config);
        stop_cheat_caller_address(*self.vault);
    }
}
