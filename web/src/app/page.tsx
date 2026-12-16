"use client";

import { NetworkGuard } from "@/components/network-guard";
import { DepositCard, PositionCard, WithdrawalsCard, WithdrawCard } from "@/components/private/actions";
import { OperatorCard } from "@/components/private/operator";
import { Contracts, TrackRecord, VaultHeading, VaultNumbers } from "@/components/private/overview";
import { useApp } from "@/components/providers";
import { Notice } from "@/components/ui";
import { usePrivateOverview, usePrivatePosition } from "@/hooks/use-private-vault";
import { describeError } from "@/lib/errors";
import { shortAddress } from "@/lib/format";

export default function PrivateVaultPage() {
  const { config } = useApp();
  const overview = usePrivateOverview();
  const position = usePrivatePosition(overview.data);

  if (overview.isPending) {
    return (
      <p className="text-muted font-mono text-xs">
        Reading vault {shortAddress(config.privateVaultAddress)} on Starknet {config.network}…
      </p>
    );
  }
  if (overview.isError) {
    return (
      <Notice tone="error">
        Could not read the vault: {describeError(overview.error)}. Check the RPC URL in
        src/config/sepolia-private.json or NEXT_PUBLIC_STARKNET_RPC_URL.
      </Notice>
    );
  }

  const vault = overview.data;
  return (
    <div className="space-y-5">
      <NetworkGuard />
      <VaultHeading vault={vault} />
      {vault.flags.escapeMode && (
        <Notice tone="warning">
          The escape hatch is open. Deposits are off and holders can redeem in kind.
        </Notice>
      )}
      <VaultNumbers vault={vault} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-5">
          <TrackRecord vault={vault} />
          <Contracts />
        </div>
        <div className="space-y-5">
          <PositionCard vault={vault} position={position.data} />
          <DepositCard vault={vault} position={position.data} />
          <WithdrawCard vault={vault} position={position.data} />
          <WithdrawalsCard vault={vault} position={position.data} />
          <OperatorCard vault={vault} pending={position.data?.allPending ?? []} />
        </div>
      </div>
    </div>
  );
}
