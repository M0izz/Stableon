"use client";

import { erc20Abi, proofCrowdVaultAbi, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import type { Address } from "viem";
import { useReadContract, useReadContracts } from "wagmi";
import { useNetwork } from "@/lib/network";
import { useProofCrowdAddresses } from "@/lib/useAddresses";

export function useToken() {
  const { net } = useNetwork();
  const appChain = net.chain;
  const { vault } = useProofCrowdAddresses();

  const fromVault = useReadContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "token",
    chainId: appChain.id,
    query: { enabled: Boolean(vault) },
  });

  const address: Address | undefined = fromVault.data ?? (net.key === "local" ? undefined : TUSD8_ADDRESS);
  const meta = useReadContracts({
    contracts: address
      ? [
          { address, abi: erc20Abi, functionName: "decimals", chainId: appChain.id },
          { address, abi: erc20Abi, functionName: "symbol", chainId: appChain.id },
        ]
      : [],
    query: { enabled: Boolean(address) },
  });

  const decimals = (meta.data?.[0]?.result as number | undefined) ?? 6;
  const symbol = (meta.data?.[1]?.result as string | undefined) ?? "tUSD8";
  return { address, decimals, symbol, isLoading: fromVault.isLoading || meta.isLoading };
}
