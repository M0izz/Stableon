import { NextResponse } from "next/server";
import {
  createPublicClient,
  createWalletClient,
  http,
  isAddress,
  isHex,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { isAnvilAccount, proofCrowdVaultAbi } from "@aevum-kit/aevum";
import { networkByChainId } from "@/lib/env";

export async function POST(req: Request) {
  const relayerKey = process.env.RELAYER_PRIVATE_KEY?.trim() as Hex | undefined;
  if (!relayerKey || !isHex(relayerKey)) {
    return NextResponse.json(
      { error: "Gasless relayer is not configured (set RELAYER_PRIVATE_KEY in web/.env.local)." },
      { status: 503 },
    );
  }

  try {
    const body = (await req.json()) as {
      action: "fund" | "service";
      chainId: number;
      vault: Address;
      campaignId: string;
      orderId?: Hex;
      from: Address;
      amount: string;
      validAfter: string;
      validBefore: string;
      salt: Hex;
      v: number;
      r: Hex;
      s: Hex;
    };

    const net = networkByChainId(body.chainId);
    if (!net) {
      return NextResponse.json({ error: "Unsupported chainId" }, { status: 400 });
    }
    if (!isAddress(body.vault) || !isAddress(body.from)) {
      return NextResponse.json({ error: "Invalid vault or sender address" }, { status: 400 });
    }

    const account = privateKeyToAccount(relayerKey);
    if (net.key === "aevum" && isAnvilAccount(account.address)) {
      return NextResponse.json(
        { error: "Public anvil test keys are refused on Aevum testnet." },
        { status: 403 },
      );
    }

    const publicClient = createPublicClient({
      chain: net.chain,
      transport: http(net.chain.rpcUrls.default.http[0]),
    });
    const walletClient = createWalletClient({
      account,
      chain: net.chain,
      transport: http(net.chain.rpcUrls.default.http[0]),
    });

    if (body.action === "service" && body.orderId) {
      const args = [
        BigInt(body.campaignId),
        body.orderId,
        body.from,
        BigInt(body.amount),
        BigInt(body.validAfter),
        BigInt(body.validBefore),
        body.salt,
        body.v,
        body.r,
        body.s,
      ] as const;
      await publicClient.simulateContract({
        account,
        address: body.vault,
        abi: proofCrowdVaultAbi,
        functionName: "payForServiceWithAuthorization",
        args,
      });
      const hash = await walletClient.writeContract({
        address: body.vault,
        abi: proofCrowdVaultAbi,
        functionName: "payForServiceWithAuthorization",
        args,
        type: "legacy",
      });
      return NextResponse.json({ hash });
    }

    const args = [
      BigInt(body.campaignId),
      body.from,
      BigInt(body.amount),
      BigInt(body.validAfter),
      BigInt(body.validBefore),
      body.salt,
      body.v,
      body.r,
      body.s,
    ] as const;
    await publicClient.simulateContract({
      account,
      address: body.vault,
      abi: proofCrowdVaultAbi,
      functionName: "fundCampaignWithAuthorization",
      args,
    });
    const hash = await walletClient.writeContract({
      address: body.vault,
      abi: proofCrowdVaultAbi,
      functionName: "fundCampaignWithAuthorization",
      args,
      type: "legacy",
    });
    return NextResponse.json({ hash });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Relay failed" },
      { status: 400 },
    );
  }
}
