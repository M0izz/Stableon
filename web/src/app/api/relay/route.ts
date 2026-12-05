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

const MIN_RELAY_AMOUNT = 1_000_000n; // 1 tUSD8 (6 decimals) minimum to block dust gas-drain
const MAX_AUTH_WINDOW_SECONDS = 3600n; // 1 hour max validity window
const RATE_WINDOW_MS = 60_000;
const MAX_REQ_PER_IP_PER_MIN = 10;
const MAX_REQ_PER_SENDER_PER_MIN = 6;
const DAILY_TX_LIMIT = Math.max(1, Number(process.env.RELAYER_DAILY_TX_LIMIT ?? 200));

const ipBuckets = new Map<string, number[]>();
const senderBuckets = new Map<string, number[]>();
let dailyResetDay = new Date().toISOString().slice(0, 10);
let dailyTxCount = 0;

function checkRateLimit(map: Map<string, number[]>, key: string, limit: number, now: number): boolean {
  const recent = (map.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= limit) {
    map.set(key, recent);
    return false;
  }
  recent.push(now);
  map.set(key, recent);
  return true;
}

function getClientIp(req: Request): string {
  const trustedHeader = process.env.TRUSTED_IP_HEADER?.trim();
  if (trustedHeader) {
    const val = req.headers.get(trustedHeader);
    if (val) return val.split(",")[0].trim();
  }
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",").pop()?.trim() || "unknown";
  return "unknown";
}

export async function POST(req: Request) {
  const relayerKey = process.env.RELAYER_PRIVATE_KEY?.trim() as Hex | undefined;
  if (!relayerKey || !isHex(relayerKey) || relayerKey.length !== 66) {
    return NextResponse.json(
      { error: "Gasless relayer is not configured (set RELAYER_PRIVATE_KEY in web/.env.local)." },
      { status: 503 },
    );
  }

  try {
    const nowMs = Date.now();
    const today = new Date(nowMs).toISOString().slice(0, 10);
    if (today !== dailyResetDay) {
      dailyResetDay = today;
      dailyTxCount = 0;
    }
    if (dailyTxCount >= DAILY_TX_LIMIT) {
      return NextResponse.json({ error: "Relayer daily limit reached. Try again tomorrow." }, { status: 429 });
    }

    const clientIp = getClientIp(req);
    if (!checkRateLimit(ipBuckets, clientIp, MAX_REQ_PER_IP_PER_MIN, nowMs)) {
      return NextResponse.json({ error: "Too many relay requests from this IP." }, { status: 429 });
    }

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

    // Enforce configured vault allowlist so attackers cannot relay arbitrary contracts
    if (!net.contracts.vault || body.vault.toLowerCase() !== net.contracts.vault.toLowerCase()) {
      return NextResponse.json(
        { error: "Relayer only sponsors transactions for the configured ProofCrowdVault." },
        { status: 403 },
      );
    }

    if (!checkRateLimit(senderBuckets, body.from.toLowerCase(), MAX_REQ_PER_SENDER_PER_MIN, nowMs)) {
      return NextResponse.json({ error: "Too many relay requests for this sender." }, { status: 429 });
    }

    const amount = BigInt(body.amount);
    if (amount < MIN_RELAY_AMOUNT) {
      return NextResponse.json({ error: "Minimum gasless amount is 1 tUSD8." }, { status: 400 });
    }

    const nowSec = BigInt(Math.floor(nowMs / 1000));
    const validAfter = BigInt(body.validAfter);
    const validBefore = BigInt(body.validBefore);
    if (validBefore <= nowSec || validBefore > nowSec + MAX_AUTH_WINDOW_SECONDS || validAfter > nowSec) {
      return NextResponse.json(
        { error: "Authorization validity window must be active and at most 1 hour." },
        { status: 400 },
      );
    }

    if (
      !isHex(body.salt, { strict: true }) ||
      body.salt.length !== 66 ||
      !isHex(body.r, { strict: true }) ||
      body.r.length !== 66 ||
      !isHex(body.s, { strict: true }) ||
      body.s.length !== 66 ||
      (body.v !== 27 && body.v !== 28)
    ) {
      return NextResponse.json({ error: "Malformed EIP-3009 signature parameters." }, { status: 400 });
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
      transport: http(net.chain.rpcUrls.default.http[0], { timeout: 20_000 }),
    });
    const walletClient = createWalletClient({
      account,
      chain: net.chain,
      transport: http(net.chain.rpcUrls.default.http[0], { timeout: 20_000 }),
    });

    if (body.action === "service") {
      if (!body.orderId || !isHex(body.orderId, { strict: true }) || body.orderId.length !== 66) {
        return NextResponse.json({ error: "Valid 32-byte orderId required." }, { status: 400 });
      }
      const args = [
        BigInt(body.campaignId),
        body.orderId,
        body.from,
        amount,
        validAfter,
        validBefore,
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
      dailyTxCount += 1;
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
      amount,
      validAfter,
      validBefore,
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
    dailyTxCount += 1;
    const hash = await walletClient.writeContract({
      address: body.vault,
      abi: proofCrowdVaultAbi,
      functionName: "fundCampaignWithAuthorization",
      args,
      type: "legacy",
    });
    return NextResponse.json({ hash });
  } catch (err) {
    console.error("[relay] failed:", err);
    return NextResponse.json({ error: "Relay simulation or submission failed." }, { status: 400 });
  }
}
