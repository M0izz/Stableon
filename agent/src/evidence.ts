import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  addressUrl,
  aevumTestnet,
  erc8004RegistryAbi,
  getLogsChunked,
  proofCrowdVaultAbi,
  txUrl,
} from "@aevum-kit/aevum";
import { createPublicClient, formatUnits, http, isAddress, type AbiEvent, type Address } from "viem";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function loadEnvLocal(): Record<string, string> {
  const envPath = path.join(ROOT, "web/.env.local");
  if (!fs.existsSync(envPath)) return {};
  const map: Record<string, string> = {};
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) map[m[1]] = m[2].trim();
  }
  return map;
}

function getAbiEvent(abi: readonly unknown[], name: string): AbiEvent {
  const item = abi.find((e) => (e as { type?: string; name?: string }).type === "event" && (e as { name?: string }).name === name);
  if (!item) throw new Error(`Missing event ${name} in ABI`);
  return item as AbiEvent;
}

async function main() {
  const env = { ...loadEnvLocal(), ...process.env };
  const registry = env.NEXT_PUBLIC_REGISTRY_AEVUM;
  const passNft = env.NEXT_PUBLIC_PASS_NFT_AEVUM;
  const vault = env.NEXT_PUBLIC_VAULT_AEVUM;
  const deployBlockRaw = env.NEXT_PUBLIC_DEPLOY_BLOCK_AEVUM ?? "0";

  if (!registry || !passNft || !vault || !isAddress(registry) || !isAddress(passNft) || !isAddress(vault)) {
    throw new Error("Missing valid Aevum addresses in web/.env.local");
  }

  const client = createPublicClient({
    chain: aevumTestnet,
    transport: http(aevumTestnet.rpcUrls.default.http[0]),
  });

  const latestBlock = await client.getBlockNumber();
  const parsedStart = /^\d+$/.test(deployBlockRaw) && BigInt(deployBlockRaw) > 0n ? BigInt(deployBlockRaw) : latestBlock - 5000n;
  const fromBlock = parsedStart > 0n ? parsedStart : 0n;

  console.log(`Scanning Aevum logs from block ${fromBlock} to ${latestBlock}...`);

  const [
    passportLogs,
    campaignCreatedLogs,
    fundedLogs,
    deliverableLogs,
    attestedLogs,
    finalizedLogs,
    freezeVoteLogs,
    circuitBreakerLogs,
    rageQuitLogs,
    servicePaidLogs,
    royaltyClaimedLogs,
    payrollClaimedLogs,
  ] = await Promise.all([
    getLogsChunked(client, {
      address: registry as Address,
      event: getAbiEvent(erc8004RegistryAbi, "PassportRegistered"),
      fromBlock,
      toBlock: latestBlock,
    }),
    getLogsChunked(client, {
      address: vault as Address,
      event: getAbiEvent(proofCrowdVaultAbi, "CampaignCreated"),
      fromBlock,
      toBlock: latestBlock,
    }),
    getLogsChunked(client, {
      address: vault as Address,
      event: getAbiEvent(proofCrowdVaultAbi, "CampaignFunded"),
      fromBlock,
      toBlock: latestBlock,
    }),
    getLogsChunked(client, {
      address: vault as Address,
      event: getAbiEvent(proofCrowdVaultAbi, "DeliverableSubmitted"),
      fromBlock,
      toBlock: latestBlock,
    }),
    getLogsChunked(client, {
      address: vault as Address,
      event: getAbiEvent(proofCrowdVaultAbi, "MilestoneAttested"),
      fromBlock,
      toBlock: latestBlock,
    }),
    getLogsChunked(client, {
      address: vault as Address,
      event: getAbiEvent(proofCrowdVaultAbi, "MilestoneFinalized"),
      fromBlock,
      toBlock: latestBlock,
    }),
    getLogsChunked(client, {
      address: vault as Address,
      event: getAbiEvent(proofCrowdVaultAbi, "MilestoneFreezeVoted"),
      fromBlock,
      toBlock: latestBlock,
    }),
    getLogsChunked(client, {
      address: vault as Address,
      event: getAbiEvent(proofCrowdVaultAbi, "CircuitBreakerTripped"),
      fromBlock,
      toBlock: latestBlock,
    }),
    getLogsChunked(client, {
      address: vault as Address,
      event: getAbiEvent(proofCrowdVaultAbi, "RageQuitExecuted"),
      fromBlock,
      toBlock: latestBlock,
    }),
    getLogsChunked(client, {
      address: vault as Address,
      event: getAbiEvent(proofCrowdVaultAbi, "ServiceRevenuePaid"),
      fromBlock,
      toBlock: latestBlock,
    }),
    getLogsChunked(client, {
      address: vault as Address,
      event: getAbiEvent(proofCrowdVaultAbi, "RoyaltiesClaimed"),
      fromBlock,
      toBlock: latestBlock,
    }),
    getLogsChunked(client, {
      address: vault as Address,
      event: getAbiEvent(proofCrowdVaultAbi, "PayrollClaimed"),
      fromBlock,
      toBlock: latestBlock,
    }),
  ]);

  const nextCampaignId = await client.readContract({
    address: vault as Address,
    abi: proofCrowdVaultAbi,
    functionName: "nextCampaignId",
  });
  const count = Number(nextCampaignId) - 1;

  const campaignsSummary = [];
  for (let i = 1; i <= count; i++) {
    const cid = BigInt(i);
    const [c, rq] = await Promise.all([
      client.readContract({ address: vault as Address, abi: proofCrowdVaultAbi, functionName: "getCampaign", args: [cid] }),
      client.readContract({ address: vault as Address, abi: proofCrowdVaultAbi, functionName: "isRageQuitEligible", args: [cid] }),
    ]);
    const cidTx = (logs: Array<{ args?: Record<string, unknown>; transactionHash?: string | null }>) =>
      logs
        .filter((l) => String((l.args as { campaignId?: bigint })?.campaignId ?? "") === cid.toString())
        .map((l) => l.transactionHash)
        .filter((h): h is string => Boolean(h));

    campaignsSummary.push({
      id: Number(cid),
      title: c.title,
      creator: c.creator,
      verifier: c.verifier,
      goalTusd8: formatUnits(c.goalAmount, 6),
      totalFundedTusd8: formatUnits(c.totalFunded, 6),
      totalReleasedTusd8: formatUnits(c.totalReleased, 6),
      totalRefundedTusd8: formatUnits(c.totalRefunded, 6),
      totalRevenueTusd8: formatUnits(c.totalRevenueCollected, 6),
      circuitBreakerTripped: c.circuitBreakerTripped,
      rageQuitEligible: rq,
      receipts: {
        created: cidTx(campaignCreatedLogs as never[]),
        funded: cidTx(fundedLogs as never[]),
        deliverables: cidTx(deliverableLogs as never[]),
        attested: cidTx(attestedLogs as never[]),
        finalized: cidTx(finalizedLogs as never[]),
        freezeVotes: cidTx(freezeVoteLogs as never[]),
        circuitBreaker: cidTx(circuitBreakerLogs as never[]),
        rageQuits: cidTx(rageQuitLogs as never[]),
        servicePayments: cidTx(servicePaidLogs as never[]),
        royaltyClaims: cidTx(royaltyClaimedLogs as never[]),
      },
    });
  }

  const receiptsOut = {
    generatedAt: new Date().toISOString(),
    chainId: aevumTestnet.id,
    fromBlock: fromBlock.toString(),
    latestBlock: latestBlock.toString(),
    contracts: { registry, passNft, vault },
    passportsRegistered: (passportLogs as Array<{ transactionHash: string | null; args?: { handle?: string; payoutWallet?: string } }>).map((l) => ({
      tx: l.transactionHash,
      handle: l.args?.handle,
      wallet: l.args?.payoutWallet,
    })),
    payrollClaims: (payrollClaimedLogs as Array<{ transactionHash: string | null }>).map((l) => l.transactionHash).filter(Boolean),
    campaigns: campaignsSummary,
  };

  const genDir = path.join(ROOT, "web/src/generated");
  fs.mkdirSync(genDir, { recursive: true });
  fs.writeFileSync(path.join(genDir, "receipts.json"), JSON.stringify(receiptsOut, null, 2) + "\n", "utf8");

  const lines: string[] = [
    "# On-Chain Evidence Log — QDay Aevum Testnet (Chain 44005)",
    "",
    `> Auto-generated from live RPC logs (\`blocks ${fromBlock.toString()}..${latestBlock.toString()}\`) via \`pnpm evidence:aevum\`.`,
    "",
    "## Deployed Contracts",
    "",
    "| Contract | Address | Explorer |",
    "| --- | --- | --- |",
    `| ERC8004Registry | \`${registry}\` | [View Contract](${addressUrl(registry)}) |`,
    `| ProofPassNFT | \`${passNft}\` | [View Contract](${addressUrl(passNft)}) |`,
    `| ProofCrowdVault | \`${vault}\` | [View Contract](${addressUrl(vault)}) |`,
    "",
    `## Registered ERC-8004 Passports (${receiptsOut.passportsRegistered.length})`,
    "",
  ];

  if (receiptsOut.passportsRegistered.length === 0) {
    lines.push("_No passports indexed in this block range yet._", "");
  } else {
    lines.push("| Handle | Wallet | Registration Tx |", "| --- | --- | --- |");
    for (const p of receiptsOut.passportsRegistered) {
      lines.push(`| \`@${p.handle ?? "unknown"}\` | \`${p.wallet ?? ""}\` | [\`${String(p.tx).slice(0, 14)}…\`](${txUrl(String(p.tx))}) |`);
    }
    lines.push("");
  }

  lines.push(`## Verified Campaigns (${campaignsSummary.length})`, "");
  if (campaignsSummary.length === 0) {
    lines.push("_No campaigns deployed in this block range yet._", "");
  } else {
    for (const c of campaignsSummary) {
      lines.push(
        `### Campaign #${c.id}: ${c.title}`,
        `- Goal / Funded / Released / Refunded: **${c.goalTusd8}** / **${c.totalFundedTusd8}** / **${c.totalReleasedTusd8}** / **${c.totalRefundedTusd8} tUSD8**`,
        `- Service Revenue Collected: **${c.totalRevenueTusd8} tUSD8**`,
        `- Circuit Breaker Tripped: \`${c.circuitBreakerTripped}\` · Rage-Quit Eligible: \`${c.rageQuitEligible}\``,
      );
      const txGroups: Array<[string, string[]]> = [
        ["Created", c.receipts.created],
        ["Funded", c.receipts.funded],
        ["Deliverables", c.receipts.deliverables],
        ["PQ Attested", c.receipts.attested],
        ["Finalized", c.receipts.finalized],
        ["Freeze Votes", c.receipts.freezeVotes],
        ["Circuit Breaker", c.receipts.circuitBreaker],
        ["Rage-Quit Refunds", c.receipts.rageQuits],
        ["Service Payments", c.receipts.servicePayments],
        ["Royalty Claims", c.receipts.royaltyClaims],
      ];
      for (const [label, hashes] of txGroups) {
        if (hashes.length > 0) {
          lines.push(`- ${label}: ${hashes.map((h) => `[\`${h.slice(0, 12)}…\`](${txUrl(h)})`).join(", ")}`);
        }
      }
      lines.push("");
    }
  }

  fs.mkdirSync(path.join(ROOT, "docs"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "docs/EVIDENCE.md"), lines.join("\n"), "utf8");
  console.log(`Generated docs/EVIDENCE.md and web/src/generated/receipts.json (${campaignsSummary.length} campaigns).`);
}

main().catch((err) => {
  console.error("Evidence generation failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
