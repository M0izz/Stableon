import { createPublicClient, http, type Address } from "viem";
import { aevumTestnet, erc8004RegistryAbi } from "@aevum-kit/aevum";

export interface CopCheckResult {
  matched: boolean;
  riskLevel: "SAFE" | "WARNING" | "CRITICAL_SPOOF";
  tokenId: bigint;
  reputationBps: number;
  registeredWallet: Address;
  entityType: number;
  reason: string;
  homoglyphFlags: string[];
  similarHandleWarning?: string;
}

const ASCII_HANDLE_RE = /^[a-zA-Z0-9_-]{3,32}$/;

export function detectHandleSpoofing(claimedHandle: string, knownHandles: string[] = []): {
  homoglyphFlags: string[];
  similarHandle?: string;
} {
  const flags: string[] = [];
  if (!ASCII_HANDLE_RE.test(claimedHandle)) {
    if (/[^\x20-\x7E]/.test(claimedHandle)) {
      flags.push("Non-ASCII / Unicode homoglyph characters detected");
    }
    if (/[\u200B-\u200D\uFEFF]/.test(claimedHandle)) {
      flags.push("Invisible zero-width character detected");
    }
    if (claimedHandle.length < 3 || claimedHandle.length > 32) {
      flags.push("Handle length outside [3..32]");
    }
    if (flags.length === 0) {
      flags.push("Disallowed punctuation or whitespace in handle");
    }
  }

  const normalized = claimedHandle.toLowerCase();
  let similarHandle: string | undefined;
  for (const known of knownHandles) {
    const k = known.toLowerCase();
    if (k !== normalized && levenshtein(k, normalized) === 1) {
      similarHandle = known;
      flags.push(`Typosquatting alert: 1-character distance from registered handle '${known}'`);
      break;
    }
  }

  return { homoglyphFlags: flags, similarHandle };
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

export async function verifyPayeeOnChain(params: {
  rpcUrl?: string;
  registryAddress: Address;
  wallet: Address;
  claimedHandle: string;
  knownHandles?: string[];
}): Promise<CopCheckResult> {
  const { homoglyphFlags, similarHandle } = detectHandleSpoofing(params.claimedHandle, params.knownHandles);
  const client = createPublicClient({
    chain: aevumTestnet,
    transport: http(params.rpcUrl ?? aevumTestnet.rpcUrls.default.http[0]),
  });

  const [matched, tokenId, reputationBps, registeredWallet, entityType, reason] = await client.readContract({
    address: params.registryAddress,
    abi: erc8004RegistryAbi,
    functionName: "verifyPayee",
    args: [params.wallet, params.claimedHandle],
  });

  const riskLevel: CopCheckResult["riskLevel"] =
    matched && homoglyphFlags.length === 0
      ? "SAFE"
      : homoglyphFlags.length > 0 || !matched
        ? "CRITICAL_SPOOF"
        : "WARNING";

  return {
    matched,
    riskLevel,
    tokenId,
    reputationBps: Number(reputationBps),
    registeredWallet,
    entityType,
    reason,
    homoglyphFlags,
    similarHandleWarning: similarHandle,
  };
}
