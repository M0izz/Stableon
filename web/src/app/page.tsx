"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import {
  authorizationWindow,
  erc20Abi,
  proofCrowdVaultAbi,
  proofPassNftAbi,
  receiveWithAuthorizationTypes,
  tusd8Domain,
  txUrl,
} from "@aevum-kit/aevum";
import { formatUnits, keccak256, parseUnits, stringToHex, toHex, type Address, type Hex } from "viem";
import { useAccount, usePublicClient, useSignTypedData, useWriteContract } from "wagmi";
import { ContractConfigBanner } from "@/components/ContractConfigBanner";
import { LiquidPrismHero } from "@/components/LiquidPrismHero";
import { VaultFlowCanvas } from "@/components/VaultFlowCanvas";
import { useToken } from "@/components/useToken";
import receiptsData from "@/generated/receipts.json";
import { explain } from "@/lib/errors";
import { useNetwork } from "@/lib/network";
import { useProofCrowdAddresses } from "@/lib/useAddresses";

interface MilestoneView {
  allocationBps: number;
  deadline: bigint;
  deliverableHash: Hex;
  proofURI: string;
  unlocksAt: bigint;
  status: number;
  disputeVotesAmount: bigint;
  payrollMerkleRoot: Hex;
  splits: Array<{ wallet: Address; handle: string; shareBps: number; vestingDuration: bigint }>;
}

interface CampaignView {
  id: bigint;
  title: string;
  creator: Address;
  verifier: Address;
  goalAmount: bigint;
  totalFunded: bigint;
  activeStakeAmount: bigint;
  totalReleased: bigint;
  royaltyBps: number;
  fundingDeadline: bigint;
  challengeWindow: bigint;
  minMilestoneCooldown: bigint;
  nextMilestoneIndex: bigint;
  milestoneCount: bigint;
  pqHashChainCommitment: Hex;
  totalRevenueCollected: bigint;
  cancelled: boolean;
  circuitBreakerTripped: boolean;
  rageQuitEligible: boolean;
  milestones: MilestoneView[];
}

const STATUS_META: Record<number, { label: string; tone: "info" | "warn" | "good" | "bad" }> = {
  0: { label: "Pending", tone: "info" },
  1: { label: "Submitted", tone: "warn" },
  2: { label: "Challenge window", tone: "warn" },
  3: { label: "Finalized", tone: "good" },
  4: { label: "Frozen", tone: "bad" },
};

const FLOW_STAGES = [
  {
    id: "Identity",
    title: "Confirmation of Payee before splits lock",
    summary:
      "Every contributor wallet and @handle is verified on ERC8004Registry before a campaign can commit splits, blocking Unicode lookalikes and wrong-wallet payouts.",
    guarantee: "Rejects Cyrillic homoglyphs and mismatched handles on-chain.",
    href: "/passports",
    cta: "Manage Passports",
  },
  {
    id: "Escrow",
    title: "Gasless EIP-3009 or standard backing",
    summary:
      "Backers sign a single EIP-712 ReceiveWithAuthorization or approve on-chain to mint a transferable ProofPassNFT representing escrow protection and revenue royalties.",
    guarantee: "Funds stay locked inside ProofCrowdVault rather than a founder wallet.",
    href: "#campaigns",
    cta: "View Campaigns",
  },
  {
    id: "Release",
    title: "Prompt firewall plus post-quantum preimage",
    summary:
      "Deliverables pass deterministic INJ-001 through INJ-006 scanning before commit, then unlock only when the verifier supplies the matching Keccak hash-chain preimage.",
    guarantee: "Resists prompt overrides in PR notes and ECDSA key leakage.",
    href: "/arena",
    cta: "Open Security Arena",
  },
  {
    id: "Streams",
    title: "Linear payroll vesting and Rage-Quit refunds",
    summary:
      "Finalized tranches split immediately or vest linearly per second. If backers hit the 20% freeze quorum or deadlines expire, Rage-Quit refunds unspent tUSD8.",
    guarantee: "Pro-rata customer service royalties flow back to ProofPass holders.",
    href: "/portfolio",
    cta: "Open Portfolio",
  },
];

function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export default function CampaignsPage() {
  const { net } = useNetwork();
  const { passNft, vault, configured } = useProofCrowdAddresses();
  const { address: userAddress, isConnected } = useAccount();
  const publicClient = usePublicClient({ chainId: net.chain.id });
  const { writeContractAsync } = useWriteContract();
  const { signTypedDataAsync } = useSignTypedData();
  const { address: tokenAddress, decimals, symbol } = useToken();

  const [campaigns, setCampaigns] = useState<CampaignView[]>([]);
  const [userPassByCampaign, setUserPassByCampaign] = useState<Record<string, bigint>>({});
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<"all" | "open" | "settled">("all");
  const [activeStage, setActiveStage] = useState(0);

  const [fundAmount, setFundAmount] = useState<Record<string, string>>({});
  const [gaslessMode, setGaslessMode] = useState<Record<string, boolean>>({});
  const [proofUriMap, setProofUriMap] = useState<Record<string, string>>({});
  const [summaryMap, setSummaryMap] = useState<Record<string, string>>({});
  const [pqPreimageMap, setPqPreimageMap] = useState<Record<string, string>>({});
  const [txNotice, setTxNotice] = useState<{ kind: "good" | "bad"; text: string; hash?: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [userTokenBalance, setUserTokenBalance] = useState<bigint | null>(null);

  const loadCampaigns = useCallback(async () => {
    if (!publicClient || !vault) {
      setCampaigns([]);
      setUserPassByCampaign({});
      return;
    }
    setLoading(true);
    try {
      const nextId = await publicClient.readContract({
        address: vault,
        abi: proofCrowdVaultAbi,
        functionName: "nextCampaignId",
      });
      const count = Number(nextId) - 1;
      const list = await Promise.all(
        Array.from({ length: count }, (_, idx) => BigInt(idx + 1)).map(async (cid) => {
          const [c, rq] = await Promise.all([
            publicClient.readContract({
              address: vault,
              abi: proofCrowdVaultAbi,
              functionName: "getCampaign",
              args: [cid],
            }),
            publicClient.readContract({
              address: vault,
              abi: proofCrowdVaultAbi,
              functionName: "isRageQuitEligible",
              args: [cid],
            }),
          ]);
          const milestones = await Promise.all(
            Array.from({ length: Number(c.milestoneCount) }, (_, m) => m).map(async (m) => {
              const [ms, splits] = await Promise.all([
                publicClient.readContract({
                  address: vault,
                  abi: proofCrowdVaultAbi,
                  functionName: "getMilestone",
                  args: [cid, BigInt(m)],
                }),
                publicClient.readContract({
                  address: vault,
                  abi: proofCrowdVaultAbi,
                  functionName: "getMilestoneSplits",
                  args: [cid, BigInt(m)],
                }),
              ]);
              return {
                allocationBps: Number(ms.allocationBps),
                deadline: ms.deadline,
                deliverableHash: ms.deliverableHash,
                proofURI: ms.proofURI,
                unlocksAt: ms.unlocksAt,
                status: Number(ms.status),
                disputeVotesAmount: ms.disputeVotesAmount,
                payrollMerkleRoot: ms.payrollMerkleRoot,
                splits: splits.map((s) => ({
                  wallet: s.wallet,
                  handle: s.handle,
                  shareBps: Number(s.shareBps),
                  vestingDuration: s.vestingDuration,
                })),
              } satisfies MilestoneView;
            }),
          );
          return {
            id: c.id,
            title: c.title,
            creator: c.creator,
            verifier: c.verifier,
            goalAmount: c.goalAmount,
            totalFunded: c.totalFunded,
            activeStakeAmount: c.activeStakeAmount,
            totalReleased: c.totalReleased,
            royaltyBps: Number(c.royaltyBps),
            fundingDeadline: c.fundingDeadline,
            challengeWindow: c.challengeWindow,
            minMilestoneCooldown: c.minMilestoneCooldown,
            nextMilestoneIndex: c.nextMilestoneIndex,
            milestoneCount: c.milestoneCount,
            pqHashChainCommitment: c.pqHashChainCommitment,
            totalRevenueCollected: c.totalRevenueCollected,
            cancelled: c.cancelled,
            circuitBreakerTripped: c.circuitBreakerTripped,
            rageQuitEligible: rq,
            milestones,
          } satisfies CampaignView;
        }),
      );
      setCampaigns(list.reverse());

      if (userAddress && tokenAddress) {
        const bal = await publicClient.readContract({
          address: tokenAddress,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [userAddress],
        });
        setUserTokenBalance(bal);
      }

      if (userAddress && passNft) {
        const nextPassId = await publicClient.readContract({
          address: vault,
          abi: proofCrowdVaultAbi,
          functionName: "nextPassId",
        });
        const passMap: Record<string, bigint> = {};
        const passIds = Array.from({ length: Math.max(0, Number(nextPassId) - 1) }, (_, idx) => BigInt(idx + 1));
        await Promise.all(
          passIds.map(async (pid) => {
            try {
              const owner = await publicClient.readContract({
                address: passNft,
                abi: proofPassNftAbi,
                functionName: "ownerOf",
                args: [pid],
              });
              if (owner.toLowerCase() === userAddress.toLowerCase()) {
                const pos = await publicClient.readContract({
                  address: vault,
                  abi: proofCrowdVaultAbi,
                  functionName: "getPassPosition",
                  args: [pid],
                });
                if (!pos.refunded && !passMap[pos.campaignId.toString()]) {
                  passMap[pos.campaignId.toString()] = pid;
                }
              }
            } catch {
              // burned pass
            }
          }),
        );
        setUserPassByCampaign(passMap);
      } else {
        setUserPassByCampaign({});
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [publicClient, vault, passNft, userAddress, tokenAddress]);

  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  async function handleFund(c: CampaignView) {
    if (!vault || !tokenAddress || !publicClient || !userAddress) return;
    const key = `fund-${c.id}`;
    setBusyKey(key);
    setTxNotice(null);
    try {
      const amtStr = fundAmount[c.id.toString()] || "5";
      const amount = parseUnits(amtStr, decimals);
      const isGasless = Boolean(gaslessMode[c.id.toString()]);

      if (isGasless) {
        const rand = new Uint8Array(32);
        crypto.getRandomValues(rand);
        const salt = toHex(rand);
        const nonce = await publicClient.readContract({
          address: vault,
          abi: proofCrowdVaultAbi,
          functionName: "authorizationNonce",
          args: [c.id, userAddress, salt],
        });
        const { validAfter, validBefore } = authorizationWindow(900);
        const signature = await signTypedDataAsync({
          domain: tusd8Domain(net.chain.id, tokenAddress),
          types: receiveWithAuthorizationTypes,
          primaryType: "ReceiveWithAuthorization",
          message: {
            from: userAddress,
            to: vault,
            value: amount,
            validAfter,
            validBefore,
            nonce,
          },
        });
        const r = `0x${signature.slice(2, 66)}` as Hex;
        const s = `0x${signature.slice(66, 130)}` as Hex;
        const v = Number.parseInt(signature.slice(130, 132), 16);

        const res = await fetch("/api/relay", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "fund",
            chainId: net.chain.id,
            vault,
            campaignId: c.id.toString(),
            from: userAddress,
            amount: amount.toString(),
            validAfter: validAfter.toString(),
            validBefore: validBefore.toString(),
            salt,
            v,
            r,
            s,
          }),
        });
        const data = (await res.json()) as { hash?: string; error?: string };
        if (!res.ok || !data.hash) throw new Error(data.error ?? "Relayer rejected signature");
        await publicClient.waitForTransactionReceipt({ hash: data.hash as Hex });
        setTxNotice({
          kind: "good",
          text: `Gaslessly funded ${amtStr} ${symbol} and minted ProofPassNFT.`,
          hash: data.hash,
        });
      } else {
        const allowance = await publicClient.readContract({
          address: tokenAddress,
          abi: erc20Abi,
          functionName: "allowance",
          args: [userAddress, vault],
        });
        if (allowance < amount) {
          const approveHash = await writeContractAsync({
            address: tokenAddress,
            abi: erc20Abi,
            functionName: "approve",
            args: [vault, amount],
            type: "legacy",
          });
          await publicClient.waitForTransactionReceipt({ hash: approveHash });
        }
        const fundHash = await writeContractAsync({
          address: vault,
          abi: proofCrowdVaultAbi,
          functionName: "fundCampaign",
          args: [c.id, amount],
          type: "legacy",
        });
        await publicClient.waitForTransactionReceipt({ hash: fundHash });
        setTxNotice({
          kind: "good",
          text: `Funded ${amtStr} ${symbol} and minted ProofPassNFT.`,
          hash: fundHash,
        });
      }
      await loadCampaigns();
    } catch (err) {
      setTxNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSubmitDeliverable(c: CampaignView, mIdx: number) {
    if (!vault || !publicClient) return;
    const key = `submit-${c.id}-${mIdx}`;
    setBusyKey(key);
    setTxNotice(null);
    try {
      const proofURI = proofUriMap[`${c.id}-${mIdx}`] || "https://github.com/M0izz/Stableon/commit/6398c2f";
      const summary = summaryMap[`${c.id}-${mIdx}`] || "Milestone implementation complete with passing tests.";

      const vRes = await fetch("/api/agent/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          campaignId: Number(c.id),
          milestoneIndex: mIdx,
          proofURI,
          deliverableSummary: summary,
          testsPassed: 4,
          testsTotal: 4,
        }),
      });
      const vJson = (await vRes.json()) as {
        deliverableHash: Hex;
        firewallBlocked: boolean;
        summary: string;
      };
      if (vJson.firewallBlocked) {
        throw new Error(`Firewall blocked submission before on-chain commit: ${vJson.summary}`);
      }

      const txHash = await writeContractAsync({
        address: vault,
        abi: proofCrowdVaultAbi,
        functionName: "submitDeliverable",
        args: [c.id, BigInt(mIdx), vJson.deliverableHash, proofURI],
        type: "legacy",
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      setTxNotice({ kind: "good", text: `Deliverable submitted for Milestone ${mIdx + 1}.`, hash: txHash });
      await loadCampaigns();
    } catch (err) {
      setTxNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAttestMilestone(c: CampaignView, mIdx: number, deliverableHash: Hex) {
    if (!vault || !publicClient) return;
    const key = `attest-${c.id}-${mIdx}`;
    setBusyKey(key);
    setTxNotice(null);
    try {
      const preimage = (pqPreimageMap[`${c.id}-${mIdx}`] ?? "").trim() as Hex;
      if (!preimage.startsWith("0x") || preimage.length !== 66) {
        throw new Error("Enter the 32-byte Post-Quantum Hash-Chain preimage (0x + 64 hex chars).");
      }
      const evidenceHash = keccak256(stringToHex(`verified-${c.id}-${mIdx}-${Date.now()}`));
      const txHash = await writeContractAsync({
        address: vault,
        abi: proofCrowdVaultAbi,
        functionName: "attestMilestone",
        args: [c.id, BigInt(mIdx), deliverableHash, evidenceHash, preimage, "ERC-8004 Verifier checks passed"],
        type: "legacy",
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      setTxNotice({
        kind: "good",
        text: `Milestone ${mIdx + 1} attested with PQ preimage. Challenge window active.`,
        hash: txHash,
      });
      await loadCampaigns();
    } catch (err) {
      setTxNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleFinalizeMilestone(c: CampaignView, mIdx: number) {
    if (!vault || !publicClient) return;
    const key = `finalize-${c.id}-${mIdx}`;
    setBusyKey(key);
    setTxNotice(null);
    try {
      const txHash = await writeContractAsync({
        address: vault,
        abi: proofCrowdVaultAbi,
        functionName: "finalizeMilestone",
        args: [c.id, BigInt(mIdx)],
        type: "legacy",
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      setTxNotice({
        kind: "good",
        text: `Milestone ${mIdx + 1} finalized and payroll distributed in ${symbol}.`,
        hash: txHash,
      });
      await loadCampaigns();
    } catch (err) {
      setTxNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleVoteFreeze(c: CampaignView, mIdx: number, passId: bigint) {
    if (!vault || !publicClient) return;
    const key = `freeze-${c.id}-${mIdx}`;
    setBusyKey(key);
    setTxNotice(null);
    try {
      const txHash = await writeContractAsync({
        address: vault,
        abi: proofCrowdVaultAbi,
        functionName: "voteFreezeMilestone",
        args: [passId, BigInt(mIdx)],
        type: "legacy",
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      setTxNotice({
        kind: "good",
        text: `Freeze vote recorded with ProofPass #${passId.toString()} on Milestone ${mIdx + 1}.`,
        hash: txHash,
      });
      await loadCampaigns();
    } catch (err) {
      setTxNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCancelCampaign(c: CampaignView) {
    if (!vault || !publicClient) return;
    const key = `cancel-${c.id}`;
    setBusyKey(key);
    setTxNotice(null);
    try {
      const txHash = await writeContractAsync({
        address: vault,
        abi: proofCrowdVaultAbi,
        functionName: "cancelCampaign",
        args: [c.id],
        type: "legacy",
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      setTxNotice({
        kind: "good",
        text: `Campaign #${c.id.toString()} cancelled. Backers can reclaim funds via Rage-Quit.`,
        hash: txHash,
      });
      await loadCampaigns();
    } catch (err) {
      setTxNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusyKey(null);
    }
  }

  const stats = useMemo(() => {
    const totalFunded = campaigns.reduce((acc, c) => acc + c.totalFunded, 0n);
    const totalRevenue = campaigns.reduce((acc, c) => acc + c.totalRevenueCollected, 0n);
    const settledMilestones = campaigns.reduce(
      (acc, c) => acc + c.milestones.filter((m) => m.status === 3).length,
      0,
    );
    return {
      count: campaigns.length,
      totalFundedFormatted: Number(formatUnits(totalFunded, decimals)).toLocaleString(undefined, {
        maximumFractionDigits: 2,
      }),
      totalRevenueFormatted: Number(formatUnits(totalRevenue, decimals)).toLocaleString(undefined, {
        maximumFractionDigits: 2,
      }),
      settledMilestones,
    };
  }, [campaigns, decimals]);

  const filteredCampaigns = useMemo(() => {
    return campaigns.filter((c) => {
      const m0Pending = c.milestones[0]?.status === 0;
      const fundingOpen = c.nextMilestoneIndex === 0n && m0Pending && !c.cancelled && !c.circuitBreakerTripped;
      if (filter === "open") return fundingOpen;
      if (filter === "settled") return !fundingOpen;
      return true;
    });
  }, [campaigns, filter]);

  const stage = FLOW_STAGES[activeStage];

  return (
    <>
      <ContractConfigBanner />
      <main className="shell">
        <section className="hero-showcase">
          <div className="hero-content">
            <div>
              <h1 className="hero-title">
                <span className="hero-dim">Escrows that release</span>
                <br />
                only on verified proof.
              </h1>
              <p className="hero-sub">
                Milestone {symbol} escrow on {net.label} guarded by ERC-8004 Confirmation of Payee, prompt-injection
                deliverable screening, and post-quantum release commitments.
              </p>
              <div className="hero-actions">
                <Link href="/launch" className="btn big">
                  Launch Campaign
                </Link>
                <Link href="/arena" className="btn secondary big">
                  Explore Security Arena
                </Link>
              </div>
            </div>

            <div className="hero-aside">
              <div>
                <div className="hero-metric-label">Settlement currency</div>
                <div className="hero-metric-val">{symbol}</div>
              </div>
              <div>
                <div className="hero-metric-label">Escrowed volume</div>
                <div className="hero-metric-val">{configured ? `${stats.totalFundedFormatted} ${symbol}` : "Unlinked"}</div>
              </div>
              <div>
                <div className="hero-metric-label">Connected balance</div>
                <div className="hero-metric-val">
                  {isConnected && userTokenBalance !== null
                    ? `${Number(formatUnits(userTokenBalance, decimals)).toLocaleString(undefined, {
                        maximumFractionDigits: 2,
                      })} ${symbol}`
                    : "Not connected"}
                </div>
              </div>
            </div>
          </div>

          <LiquidPrismHero />
        </section>

        <section className="card stack">
          <div className="row-between">
            <div>
              <h2>Settlement Architecture</h2>
              <p className="sub">{stage.summary}</p>
            </div>
            <div className="seg" role="tablist" aria-label="Protocol stages">
              {FLOW_STAGES.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={activeStage === idx}
                  onClick={() => setActiveStage(idx)}
                >
                  {item.id}
                </button>
              ))}
            </div>
          </div>

          <VaultFlowCanvas
            activeStage={activeStage}
            fundedRatio={
              campaigns[0]?.goalAmount
                ? Number(campaigns[0].totalFunded) / Math.max(1, Number(campaigns[0].goalAmount))
                : 0.72
            }
            circuitBroken={campaigns.some((c) => c.circuitBreakerTripped)}
          />

          <div className="row-between">
            <span className="fine" style={{ color: "var(--good)" }}>
              {stage.title} — {stage.guarantee}
            </span>
            <Link href={stage.href} className="btn ghost small">
              {stage.cta} <ArrowRight size={13} />
            </Link>
          </div>
        </section>

        <section className="kpi-strip" aria-label="Vault overview">
          <div className="kpi-cell">
            <div className="kpi-label">Live campaigns</div>
            <div className="kpi-value">{configured ? stats.count : "—"}</div>
            <div className="kpi-sub">Indexed from ProofCrowdVault</div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Total escrowed</div>
            <div className="kpi-value">
              {stats.totalFundedFormatted} <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{symbol}</span>
            </div>
            <div className="kpi-sub">Protected by milestone locks</div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Settled milestones</div>
            <div className="kpi-value" style={{ color: "var(--good)" }}>
              {stats.settledMilestones}
            </div>
            <div className="kpi-sub">PQ preimage attested</div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Collector revenue</div>
            <div className="kpi-value" style={{ color: "var(--accent)" }}>
              {stats.totalRevenueFormatted} <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{symbol}</span>
            </div>
            <div className="kpi-sub">Shared with ProofPass holders</div>
          </div>
        </section>

        {txNotice && (
          <div className={`notice ${txNotice.kind}`}>
            <div className="row-between">
              <strong>{txNotice.text}</strong>
              {txNotice.hash && net.hasExplorer && (
                <a href={txUrl(txNotice.hash)} target="_blank" rel="noreferrer" className="btn ghost small">
                  View receipt <ExternalLink size={12} />
                </a>
              )}
            </div>
          </div>
        )}

        <section id="campaigns" className="stack" style={{ gap: 20 }}>
          <div className="row-between">
            <div>
              <h2>Escrow campaigns</h2>
              <p className="fine" style={{ marginTop: 4 }}>
                Back active raises with gasless EIP-3009 signatures, submit milestone deliverables, or vote to freeze
                disputed releases.
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <div className="seg" role="tablist" aria-label="Filter campaigns">
                <button type="button" aria-selected={filter === "all"} onClick={() => setFilter("all")}>
                  All ({campaigns.length})
                </button>
                <button type="button" aria-selected={filter === "open"} onClick={() => setFilter("open")}>
                  Open
                </button>
                <button type="button" aria-selected={filter === "settled"} onClick={() => setFilter("settled")}>
                  Closed / Active
                </button>
              </div>
              <button
                type="button"
                className="btn secondary small"
                disabled={!configured || loading}
                onClick={() => void loadCampaigns()}
              >
                <RefreshCw size={13} className={loading ? "spin" : ""} />
                {loading ? "Syncing" : "Refresh"}
              </button>
            </div>
          </div>

          {!configured ? (
            <div className="card empty">
              <div style={{ fontWeight: 600, color: "var(--text)" }}>No contracts linked on {net.label}</div>
              <p className="fine" style={{ marginTop: 6 }}>
                Run <code>pnpm deploy:aevum</code> or open the network setup bar above to configure addresses.
              </p>
            </div>
          ) : filteredCampaigns.length === 0 ? (
            <div className="card empty">
              <div style={{ fontWeight: 600, color: "var(--text)" }}>
                {campaigns.length === 0 ? "No campaigns created yet" : "No campaigns match this filter"}
              </div>
              <div style={{ marginTop: 14 }}>
                <Link href="/launch" className="btn small">
                  Launch campaign
                </Link>
              </div>
            </div>
          ) : (
            <div className="stack" style={{ gap: 20 }}>
              {filteredCampaigns.map((c) => {
                const pct =
                  c.goalAmount > 0n ? Math.min(100, Number((c.totalFunded * 100n) / c.goalAmount)) : 0;
                const fundingLocked = c.nextMilestoneIndex > 0n || (c.milestones[0] && c.milestones[0].status !== 0);
                const allDone = c.nextMilestoneIndex >= c.milestoneCount && c.milestoneCount > 0n;
                const receiptEntry = (
                  receiptsData.campaigns as Array<{
                    id: number;
                    receipts?: Record<string, string[]>;
                  }>
                )?.find((r) => BigInt(r.id) === c.id);
                const lastTx =
                  receiptEntry?.receipts?.finalized?.[0] ??
                  receiptEntry?.receipts?.rageQuits?.[0] ??
                  receiptEntry?.receipts?.funded?.[0] ??
                  receiptEntry?.receipts?.created?.[0];

                return (
                  <article key={c.id.toString()} className="card stack" style={{ gap: 18 }}>
                    <div className="row-between" style={{ alignItems: "flex-start" }}>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <span className="tag num">#{c.id.toString()}</span>
                          {c.circuitBreakerTripped ? (
                            <span className="status-pill bad">Circuit breaker tripped</span>
                          ) : c.rageQuitEligible ? (
                            <span className="status-pill warn">Rage-Quit eligible</span>
                          ) : allDone ? (
                            <span className="status-pill good">All milestones settled</span>
                          ) : fundingLocked ? (
                            <span className="status-pill info">In delivery</span>
                          ) : (
                            <span className="status-pill good">Open for backing</span>
                          )}
                        </div>
                        <h3 style={{ marginTop: 8, fontSize: 20, fontWeight: 600 }}>{c.title}</h3>
                        <p className="fine" style={{ marginTop: 4 }}>
                          Creator <span className="mono">{shortAddr(c.creator)}</span>, Verifier{" "}
                          <span className="mono">{shortAddr(c.verifier)}</span>, Royalty{" "}
                          <span className="num">{c.royaltyBps / 100}%</span>
                        </p>
                      </div>

                      <div style={{ textAlign: "right" }}>
                        <div className="total num">
                          {formatUnits(c.totalFunded, decimals)}{" "}
                          <small>
                            / {formatUnits(c.goalAmount, decimals)} {symbol}
                          </small>
                        </div>
                        <div className="fine num">{pct}% funded</div>
                      </div>
                    </div>

                    <div className="progress" aria-label={`Funding progress ${pct}%`}>
                      <span style={{ width: `${pct}%` }} />
                    </div>

                    {/* Ruled Milestones List (no nested subcards) */}
                    <div className="section-rule ruled-list">
                      {c.milestones.map((m, idx) => {
                        const isCurrent = BigInt(idx) === c.nextMilestoneIndex;
                        const isCreator = userAddress?.toLowerCase() === c.creator.toLowerCase();
                        const isVerifier = userAddress?.toLowerCase() === c.verifier.toLowerCase();
                        const meta = STATUS_META[m.status] ?? { label: "Unknown", tone: "info" };
                        return (
                          <div key={idx} className="ruled-row">
                            <div className="row-between">
                              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                                <strong className="num">
                                  Milestone {idx + 1} ({m.allocationBps / 100}%)
                                </strong>
                                <span className={`status-pill ${meta.tone}`}>{meta.label}</span>
                                <span className="fine">
                                  {m.splits
                                    .map(
                                      (s) =>
                                        `@${s.handle} (${s.shareBps / 100}%, ${s.vestingDuration > 0n ? `${s.vestingDuration.toString()}s stream` : "instant"})`,
                                    )
                                    .join(", ")}
                                </span>
                              </div>
                              {m.proofURI && (
                                <a href={m.proofURI} target="_blank" rel="noreferrer" className="fine mono">
                                  Proof <ExternalLink size={11} style={{ verticalAlign: "-1px" }} />
                                </a>
                              )}
                            </div>

                            {isCurrent && (
                              <div className="stack" style={{ gap: 10 }}>
                                {(m.status === 0 || m.status === 1) && isCreator && (
                                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                                    <input
                                      className="field"
                                      style={{ flex: "1 1 220px" }}
                                      placeholder="https://github.com/.../commit/..."
                                      value={proofUriMap[`${c.id}-${idx}`] ?? ""}
                                      onChange={(e) =>
                                        setProofUriMap((p) => ({ ...p, [`${c.id}-${idx}`]: e.target.value }))
                                      }
                                    />
                                    <input
                                      className="field"
                                      style={{ flex: "1 1 240px" }}
                                      placeholder="Deliverable summary (scanned by AI Firewall)"
                                      value={summaryMap[`${c.id}-${idx}`] ?? ""}
                                      onChange={(e) =>
                                        setSummaryMap((p) => ({ ...p, [`${c.id}-${idx}`]: e.target.value }))
                                      }
                                    />
                                    <button
                                      type="button"
                                      className="btn small"
                                      disabled={busyKey === `submit-${c.id}-${idx}`}
                                      onClick={() => void handleSubmitDeliverable(c, idx)}
                                    >
                                      {busyKey === `submit-${c.id}-${idx}` && <Loader2 size={13} className="spin" />}
                                      Submit Deliverable
                                    </button>
                                  </div>
                                )}

                                {m.status === 1 && isVerifier && (
                                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                                    <input
                                      className="field"
                                      style={{ flex: "1 1 280px" }}
                                      placeholder="Post-Quantum Hash-Chain preimage (0x...)"
                                      value={pqPreimageMap[`${c.id}-${idx}`] ?? ""}
                                      onChange={(e) =>
                                        setPqPreimageMap((p) => ({ ...p, [`${c.id}-${idx}`]: e.target.value }))
                                      }
                                    />
                                    <button
                                      type="button"
                                      className="btn small"
                                      disabled={busyKey === `attest-${c.id}-${idx}`}
                                      onClick={() => void handleAttestMilestone(c, idx, m.deliverableHash)}
                                    >
                                      {busyKey === `attest-${c.id}-${idx}` && <Loader2 size={13} className="spin" />}
                                      Attest with PQ Preimage
                                    </button>
                                  </div>
                                )}

                                {m.status === 2 && (
                                  <div className="row-between">
                                    <span className="fine">
                                      Challenge ends {new Date(Number(m.unlocksAt) * 1000).toLocaleString()}
                                    </span>
                                    <button
                                      type="button"
                                      className="btn small"
                                      disabled={busyKey === `finalize-${c.id}-${idx}`}
                                      onClick={() => void handleFinalizeMilestone(c, idx)}
                                    >
                                      {busyKey === `finalize-${c.id}-${idx}` && <Loader2 size={13} className="spin" />}
                                      Finalize Milestone
                                    </button>
                                  </div>
                                )}

                                {(m.status === 1 || m.status === 2) && !c.circuitBreakerTripped && (
                                  <div className="row-between">
                                    <span className="fine num">
                                      Freeze quorum: {formatUnits(m.disputeVotesAmount, decimals)} /{" "}
                                      {formatUnits((c.activeStakeAmount * 2000n) / 10000n, decimals)} {symbol} (20%)
                                    </span>
                                    {userPassByCampaign[c.id.toString()] !== undefined && (
                                      <button
                                        type="button"
                                        className="btn danger small"
                                        disabled={busyKey === `freeze-${c.id}-${idx}`}
                                        onClick={() => void handleVoteFreeze(c, idx, userPassByCampaign[c.id.toString()])}
                                      >
                                        {busyKey === `freeze-${c.id}-${idx}` && <Loader2 size={13} className="spin" />}
                                        Vote Freeze (Pass #{userPassByCampaign[c.id.toString()].toString()})
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Clean Footer Action Row */}
                    <div className="section-rule row-between">
                      {c.cancelled || c.circuitBreakerTripped || allDone || fundingLocked ? (
                        <>
                          <span className="fine">
                            {c.cancelled
                              ? "Campaign cancelled. Remaining backers can execute Rage-Quit in Portfolio."
                              : c.circuitBreakerTripped
                                ? "Frozen by backer quorum. Rage-Quit refunds are enabled in Portfolio."
                                : allDone
                                  ? "All milestones settled cleanly on-chain."
                                  : "Backing closed while Milestone 1 is active."}
                          </span>
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                            {lastTx && net.hasExplorer && (
                              <a href={txUrl(lastTx)} target="_blank" rel="noreferrer" className="btn ghost small">
                                Explorer receipt <ExternalLink size={12} />
                              </a>
                            )}
                            {!c.cancelled &&
                              userAddress?.toLowerCase() === c.creator.toLowerCase() &&
                              (c.totalFunded === 0n || BigInt(Math.floor(Date.now() / 1000)) > c.fundingDeadline) && (
                                <button
                                  type="button"
                                  className="btn ghost small"
                                  disabled={busyKey === `cancel-${c.id}`}
                                  onClick={() => void handleCancelCampaign(c)}
                                >
                                  Cancel campaign
                                </button>
                              )}
                          </div>
                        </>
                      ) : (
                        <>
                          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                            <input
                              className="field"
                              style={{ width: 110 }}
                              type="number"
                              min="1"
                              step="1"
                              value={fundAmount[c.id.toString()] ?? "5"}
                              onChange={(e) =>
                                setFundAmount((prev) => ({ ...prev, [c.id.toString()]: e.target.value }))
                              }
                              aria-label={`Fund amount in ${symbol}`}
                            />
                            <label
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 6,
                                fontSize: 13.5,
                                color: "var(--text-2)",
                                cursor: "pointer",
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={Boolean(gaslessMode[c.id.toString()])}
                                onChange={(e) =>
                                  setGaslessMode((prev) => ({ ...prev, [c.id.toString()]: e.target.checked }))
                                }
                              />
                              Gasless EIP-3009
                            </label>
                          </div>

                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                            {lastTx && net.hasExplorer && (
                              <a href={txUrl(lastTx)} target="_blank" rel="noreferrer" className="btn ghost small">
                                Receipt <ExternalLink size={12} />
                              </a>
                            )}
                            <button
                              type="button"
                              className="btn"
                              disabled={!isConnected || busyKey === `fund-${c.id}`}
                              onClick={() => void handleFund(c)}
                            >
                              {busyKey === `fund-${c.id}` && <Loader2 size={14} className="spin" />}
                              {busyKey === `fund-${c.id}`
                                ? "Minting ProofPass"
                                : isConnected
                                  ? "Back & Mint ProofPass"
                                  : "Connect wallet to back"}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </>
  );
}
