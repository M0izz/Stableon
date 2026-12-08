import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TUSD8_ADDRESS,
  aevumTestnet,
  authorizationWindow,
  erc20Abi,
  erc8004RegistryAbi,
  proofCrowdVaultAbi,
  receiveWithAuthorizationTypes,
  tusd8Domain,
  txUrl,
} from "@aevum-kit/aevum";
import {
  createPublicClient,
  createWalletClient,
  formatUnits,
  http,
  keccak256,
  parseUnits,
  stringToHex,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { buildPayrollMerklePackage } from "./merklePayroll.js";
import { generatePqHashChain } from "./pqChain.js";
import { verifyDeliverable } from "./verifier.js";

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const env = { ...loadEnvLocal(), ...process.env };
  const pk = (env.AEVUM_DEPLOYER_KEY || env.RELAYER_PRIVATE_KEY) as Hex | undefined;
  if (!pk || !pk.startsWith("0x")) {
    throw new Error("Set AEVUM_DEPLOYER_KEY (or RELAYER_PRIVATE_KEY in web/.env.local) before seeding Aevum.");
  }

  const registry = env.NEXT_PUBLIC_REGISTRY_AEVUM as Address;
  const vault = env.NEXT_PUBLIC_VAULT_AEVUM as Address;
  if (!registry || !vault) {
    throw new Error("Missing NEXT_PUBLIC_REGISTRY_AEVUM or NEXT_PUBLIC_VAULT_AEVUM");
  }

  const account = privateKeyToAccount(pk);
  const publicClient = createPublicClient({
    chain: aevumTestnet,
    transport: http(aevumTestnet.rpcUrls.default.http[0]),
  });
  const walletClient = createWalletClient({
    account,
    chain: aevumTestnet,
    transport: http(aevumTestnet.rpcUrls.default.http[0]),
  });

  const [balNative, balUsd] = await Promise.all([
    publicClient.getBalance({ address: account.address }),
    publicClient.readContract({
      address: TUSD8_ADDRESS,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [account.address],
    }),
  ]);
  console.log(`Wallet ${account.address}: ${formatUnits(balNative, 18)} tQDAY, ${formatUnits(balUsd, 6)} tUSD8`);

  if (balUsd < parseUnits("2.5", 6)) {
    throw new Error("Need at least 2.5 tUSD8 to execute both demo campaigns safely.");
  }

  // 1. Register ERC-8004 Passport (Verifier role so wallet can verify AND receive CoP splits)
  const [existingTokenId, existingPassport] = await publicClient.readContract({
    address: registry,
    abi: erc8004RegistryAbi,
    functionName: "getPassportByWallet",
    args: [account.address],
  });

  let handle = existingPassport.handle;
  if (existingTokenId === 0n) {
    handle = `stableon_v_${account.address.slice(2, 6).toLowerCase()}`;
    console.log(`Registering ERC-8004 Verifier Passport @${handle}...`);
    const hash = await walletClient.writeContract({
      address: registry,
      abi: erc8004RegistryAbi,
      functionName: "registerPassport",
      args: [handle, 2, account.address, "https://stableon.app/.well-known/agent.json"],
      type: "legacy",
    });
    await publicClient.waitForTransactionReceipt({ hash });
    console.log(`  -> Passport registered: ${txUrl(hash)}`);
  } else {
    console.log(`Using existing ERC-8004 Passport #${existingTokenId} (@${handle}, type=${existingPassport.entityType})`);
  }

  // Approve vault once for standard operations (Campaign #2)
  const allowance = await publicClient.readContract({
    address: TUSD8_ADDRESS,
    abi: erc20Abi,
    functionName: "allowance",
    args: [account.address, vault],
  });
  if (allowance < parseUnits("5", 6)) {
    const appHash = await walletClient.writeContract({
      address: TUSD8_ADDRESS,
      abi: erc20Abi,
      functionName: "approve",
      args: [vault, parseUnits("10", 6)],
      type: "legacy",
    });
    await publicClient.waitForTransactionReceipt({ hash: appHash });
    console.log(`Vault tUSD8 allowance approved: ${txUrl(appHash)}`);
  }

  const now = Math.floor(Date.now() / 1000);

  const openOnly = process.argv.includes("--open-only");

  if (!openOnly) {
    // =========================================================================
    // CAMPAIGN #1: HAPPY PATH (Gasless EIP-3009 + PQ Release + Stream + Service)
  // =========================================================================
  const pq1 = generatePqHashChain(2);
  const merkle1m0 = buildPayrollMerklePackage([
    {
      wallet: account.address,
      role: "Protocol Engineer",
      shareBps: 10000,
      salt: keccak256(stringToHex("c1-m0-salt")),
    },
  ]);
  const merkle1m1 = buildPayrollMerklePackage([
    {
      wallet: account.address,
      role: "Streaming Agent Verifier",
      shareBps: 10000,
      salt: keccak256(stringToHex("c1-m1-salt")),
    },
  ]);

  console.log("\nCreating Campaign #1 (Happy Path: Gasless EIP-3009 + PQ Gate + Streaming Payroll + Royalties)...");
  const c1NextBefore = await publicClient.readContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "nextCampaignId",
  });
  const create1Hash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "createCampaign",
    args: [
      {
        title: "Stableon Autonomous SDK & Streaming Vault",
        verifier: account.address,
        goalAmount: parseUnits("2", 6),
        royaltyBps: 1500, // 15%
        fundingDeadline: BigInt(now + 86400 * 7),
        challengeWindow: 8n, // short testnet window so full lifecycle settles cleanly
        minMilestoneCooldown: 0n,
        metadataHash: keccak256(stringToHex("Stableon Autonomous SDK v1")),
        pqHashChainCommitment: pq1.rootCommitment,
      },
      [
        {
          allocationBps: 5000,
          deadline: BigInt(now + 86400 * 7),
          specHash: keccak256(stringToHex("Milestone 1: Core contracts + EIP-3009 gasless funding")),
          payrollMerkleRoot: merkle1m0.root,
          splits: [{ wallet: account.address, handle, shareBps: 10000, vestingDuration: 0n }],
        },
        {
          allocationBps: 5000,
          deadline: BigInt(now + 86400 * 14),
          specHash: keccak256(stringToHex("Milestone 2: Streaming payroll + ERC-8004 verifier")),
          payrollMerkleRoot: merkle1m1.root,
          splits: [{ wallet: account.address, handle, shareBps: 10000, vestingDuration: 12n }],
        },
      ],
    ],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: create1Hash });
  const c1Id = c1NextBefore;
  console.log(`  -> Created Campaign #${c1Id}: ${txUrl(create1Hash)}`);

  // Gasless EIP-3009 Fund Campaign #1 with 2 tUSD8
  const passBefore = await publicClient.readContract({ address: vault, abi: proofCrowdVaultAbi, functionName: "nextPassId" });
  const fundSalt = keccak256(stringToHex(`fund-c1-${Date.now()}`));
  const fundNonce = await publicClient.readContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "authorizationNonce",
    args: [c1Id, account.address, fundSalt],
  });
  const fundWin = authorizationWindow(900);
  const fundAmount = parseUnits("2", 6);
  const fundSig = await walletClient.signTypedData({
    domain: tusd8Domain(aevumTestnet.id, TUSD8_ADDRESS),
    types: receiveWithAuthorizationTypes,
    primaryType: "ReceiveWithAuthorization",
    message: {
      from: account.address,
      to: vault,
      value: fundAmount,
      validAfter: fundWin.validAfter,
      validBefore: fundWin.validBefore,
      nonce: fundNonce,
    },
  });
  const fundHash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "fundCampaignWithAuthorization",
    args: [
      c1Id,
      account.address,
      fundAmount,
      fundWin.validAfter,
      fundWin.validBefore,
      fundSalt,
      Number.parseInt(fundSig.slice(130, 132), 16),
      `0x${fundSig.slice(2, 66)}` as Hex,
      `0x${fundSig.slice(66, 130)}` as Hex,
    ],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: fundHash });
  const pass1Id = passBefore;
  console.log(`  -> Gasless EIP-3009 funded 2 tUSD8 (ProofPass #${pass1Id}): ${txUrl(fundHash)}`);

  // Milestone 0: Verify deliverable -> Submit -> PQ Attest -> Finalize
  const v0 = await verifyDeliverable({
    campaignId: Number(c1Id),
    milestoneIndex: 0,
    proofURI: "https://github.com/M0izz/Stableon/commit/3ac2ea8",
    deliverableSummary: "Shanghai-safe contracts and EIP-3009 gasless funding integrated.",
    commitSha: "3ac2ea8",
    testsPassed: 100,
    testsTotal: 100,
  });
  const sub0Hash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "submitDeliverable",
    args: [c1Id, 0n, v0.deliverableHash, "https://github.com/M0izz/Stableon/commit/3ac2ea8"],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: sub0Hash });
  console.log(`  -> M0 Deliverable submitted: ${txUrl(sub0Hash)}`);

  const att0Hash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "attestMilestone",
    args: [c1Id, 0n, v0.deliverableHash, v0.evidenceHash, pq1.milestonePreimages[0], v0.summary],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: att0Hash });
  console.log(`  -> M0 PQ Attested: ${txUrl(att0Hash)}`);

  console.log("  Waiting 12s for M0 challenge window...");
  await sleep(12000);
  const fin0Hash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "finalizeMilestone",
    args: [c1Id, 0n],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: fin0Hash });
  console.log(`  -> M0 Finalized (1 tUSD8 instant split): ${txUrl(fin0Hash)}`);

  // Milestone 1: Streaming split -> Submit -> PQ Attest -> Finalize -> Claim Stream
  const streamBefore = await publicClient.readContract({ address: vault, abi: proofCrowdVaultAbi, functionName: "nextStreamId" });
  const v1 = await verifyDeliverable({
    campaignId: Number(c1Id),
    milestoneIndex: 1,
    proofURI: "https://github.com/M0izz/Stableon/commit/3ac2ea8",
    deliverableSummary: "Sablier-style linear streaming payroll and ERC-8004 verifier shipped.",
    commitSha: "3ac2ea8",
    testsPassed: 100,
    testsTotal: 100,
  });
  const sub1Hash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "submitDeliverable",
    args: [c1Id, 1n, v1.deliverableHash, "https://github.com/M0izz/Stableon/commit/3ac2ea8"],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: sub1Hash });
  const att1Hash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "attestMilestone",
    args: [c1Id, 1n, v1.deliverableHash, v1.evidenceHash, pq1.milestonePreimages[1], v1.summary],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: att1Hash });
  console.log("  Waiting 12s for M1 challenge window...");
  await sleep(12000);
  const fin1Hash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "finalizeMilestone",
    args: [c1Id, 1n],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: fin1Hash });
  console.log(`  -> M1 Finalized (created PayrollStream #${streamBefore}): ${txUrl(fin1Hash)}`);

  console.log("  Waiting 16s for 12s streaming payroll to vest 100%...");
  await sleep(16000);
  const claimStreamHash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "claimPayroll",
    args: [streamBefore],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: claimStreamHash });
  console.log(`  -> Payroll stream #${streamBefore} claimed: ${txUrl(claimStreamHash)}`);

  // Service Revenue payment (1 tUSD8 -> 0.15 royalty to ProofPass #1 + 0.85 creator) + claimRoyalties
  const orderId = keccak256(stringToHex(`service-order-${Date.now()}`));
  const svcHash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "payForService",
    args: [c1Id, orderId, parseUnits("1", 6)],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: svcHash });
  console.log(`  -> Service payment 1 tUSD8 settled (15% ProofPass royalty): ${txUrl(svcHash)}`);

  const royHash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "claimRoyalties",
    args: [pass1Id],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: royHash });
  console.log(`  -> Claimed ProofPass #${pass1Id} royalties: ${txUrl(royHash)}`);

  // =========================================================================
  // CAMPAIGN #2: BACKER DISPUTE CIRCUIT BREAKER + RAGE-QUIT REFUND PATH
  // =========================================================================
  const pq2 = generatePqHashChain(1);
  const merkle2 = buildPayrollMerklePackage([
    {
      wallet: account.address,
      role: "Audited Builder",
      shareBps: 10000,
      salt: keccak256(stringToHex("c2-m0-salt")),
    },
  ]);

  console.log("\nCreating Campaign #2 (Backer Freeze Quorum + Rage-Quit Refund Demo)...");
  const c2NextBefore = await publicClient.readContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "nextCampaignId",
  });
  const create2Hash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "createCampaign",
    args: [
      {
        title: "Sentinel Oracle Beta (Dispute & Rage-Quit Demo)",
        verifier: account.address,
        goalAmount: parseUnits("2", 6),
        royaltyBps: 1000,
        fundingDeadline: BigInt(now + 86400 * 7),
        challengeWindow: 300n, // 5 min challenge window so freeze vote succeeds easily
        minMilestoneCooldown: 0n,
        metadataHash: keccak256(stringToHex("Sentinel Oracle Dispute Demo")),
        pqHashChainCommitment: pq2.rootCommitment,
      },
      [
        {
          allocationBps: 10000,
          deadline: BigInt(now + 86400 * 10),
          specHash: keccak256(stringToHex("Disputed milestone test")),
          payrollMerkleRoot: merkle2.root,
          splits: [{ wallet: account.address, handle, shareBps: 10000, vestingDuration: 0n }],
        },
      ],
    ],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: create2Hash });
  const c2Id = c2NextBefore;
  console.log(`  -> Created Campaign #${c2Id}: ${txUrl(create2Hash)}`);

  const pass2Before = await publicClient.readContract({ address: vault, abi: proofCrowdVaultAbi, functionName: "nextPassId" });
  const fund2Hash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "fundCampaign",
    args: [c2Id, parseUnits("1.5", 6)],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: fund2Hash });
  const pass2Id = pass2Before;
  console.log(`  -> Funded Campaign #${c2Id} with 1.5 tUSD8 (ProofPass #${pass2Id}): ${txUrl(fund2Hash)}`);

  const v2 = await verifyDeliverable({
    campaignId: Number(c2Id),
    milestoneIndex: 0,
    proofURI: "https://github.com/M0izz/Stableon/commit/3ac2ea8",
    deliverableSummary: "Initial unreviewed submission triggering backer freeze quorum.",
    commitSha: "3ac2ea8",
    testsPassed: 1,
    testsTotal: 1,
  });
  const sub2Hash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "submitDeliverable",
    args: [c2Id, 0n, v2.deliverableHash, "https://github.com/M0izz/Stableon/commit/3ac2ea8"],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: sub2Hash });
  const att2Hash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "attestMilestone",
    args: [c2Id, 0n, v2.deliverableHash, v2.evidenceHash, pq2.milestonePreimages[0], v2.summary],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: att2Hash });

  // Cast backer freeze vote (100% > 20% quorum) -> trips circuit breaker
  const freezeHash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "voteFreezeMilestone",
    args: [pass2Id, 0n],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: freezeHash });
  console.log(`  -> Freeze vote tripped circuit breaker on Campaign #${c2Id}: ${txUrl(freezeHash)}`);

  // Rage-quit full 1.5 tUSD8 refund
  const rqHash = await walletClient.writeContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "rageQuit",
    args: [pass2Id],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: rqHash });
  console.log(`  -> Rage-Quit refunded 1.5 tUSD8 to backer: ${txUrl(rqHash)}`);
  }

  // =========================================================================
  // CAMPAIGN #3: OPEN FOR BACKING (Ready for live EIP-3009 / UI judge demos)
  // =========================================================================
  const c3Next = await publicClient.readContract({
    address: vault,
    abi: proofCrowdVaultAbi,
    functionName: "nextCampaignId",
  });
  if (Number(c3Next) <= 3) {
    const pq3 = generatePqHashChain(2);
    const m3_0 = buildPayrollMerklePackage([
      { wallet: account.address, role: "Core Architect", shareBps: 10000, salt: keccak256(stringToHex("c3-m0")) },
    ]);
    const m3_1 = buildPayrollMerklePackage([
      { wallet: account.address, role: "AI Security Agent", shareBps: 10000, salt: keccak256(stringToHex("c3-m1")) },
    ]);
    const create3Hash = await walletClient.writeContract({
      address: vault,
      abi: proofCrowdVaultAbi,
      functionName: "createCampaign",
      args: [
        {
          title: "Open Escrow: QDay MCP & CoP Security Oracle",
          verifier: account.address,
          goalAmount: parseUnits("5", 6),
          royaltyBps: 1500,
          fundingDeadline: BigInt(now + 86400 * 14),
          challengeWindow: 120n,
          minMilestoneCooldown: 60n,
          metadataHash: keccak256(stringToHex("Open MCP Security Oracle")),
          pqHashChainCommitment: pq3.rootCommitment,
        },
        [
          {
            allocationBps: 4000,
            deadline: BigInt(now + 86400 * 10),
            specHash: keccak256(stringToHex("Milestone 1: MCP + Prompt Firewall")),
            payrollMerkleRoot: m3_0.root,
            splits: [{ wallet: account.address, handle, shareBps: 10000, vestingDuration: 0n }],
          },
          {
            allocationBps: 6000,
            deadline: BigInt(now + 86400 * 21),
            specHash: keccak256(stringToHex("Milestone 2: Live CoP Oracle + Streams")),
            payrollMerkleRoot: m3_1.root,
            splits: [{ wallet: account.address, handle, shareBps: 10000, vestingDuration: 300n }],
          },
        ],
      ],
      type: "legacy",
    });
    await publicClient.waitForTransactionReceipt({ hash: create3Hash });
    console.log(`  -> Created Open Campaign #${c3Next}: ${txUrl(create3Hash)}`);
  }

  const [balNativeEnd, balUsdEnd] = await Promise.all([
    publicClient.getBalance({ address: account.address }),
    publicClient.readContract({
      address: TUSD8_ADDRESS,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [account.address],
    }),
  ]);
  console.log(`\nSeeding complete! End balances: ${formatUnits(balNativeEnd, 18)} tQDAY, ${formatUnits(balUsdEnd, 6)} tUSD8.`);
}

main().catch((err) => {
  console.error("Seed failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
