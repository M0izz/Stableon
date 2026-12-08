"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  CheckCircle2,
  Coins,
  ExternalLink,
  Flame,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Wallet,
  Zap,
} from "lucide-react";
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
  2: { label: "Challenge Window", tone: "warn" },
  3: { label: "Finalized", tone: "good" },
  4: { label: "Frozen", tone: "bad" },
};

const FLOW_STAGES = [
  {
    id: "cop",
    step: "01",
    title: "ERC-8004 Confirmation of Payee",
    badge: "Anti-Spoof Identity",
    icon: UserCheck,
    summary:
      "Every contributor wallet and @handle is verified on-chain via ERC8004Registry before a single milestone split can be locked.",
    guarantee: "Rejects Cyrillic homoglyphs, invisible Unicode tricks, and wallet-to-handle mismatches at deployment time.",
    href: "/passports",
    cta: "Open Passport Studio",
  },
  {
    id: "escrow",
    step: "02",
    title: "Gasless EIP-3009 Vault Backing",
    badge: "ProofPassNFT",
    icon: Zap,
    summary:
      "Backers sign a single ReceiveWithAuthorization EIP-712 message or fund directly on-chain to mint a ProofPassNFT royalty stake.",
    guarantee: "Escrowed funds stay non-custodial inside ProofCrowdVault until milestone deliverables clear verification.",
    href: "#campaigns",
    cta: "Browse Campaigns",
  },
  {
    id: "verify",
    step: "03",
    title: "Firewall + Post-Quantum Release",
    badge: "H^n(seed) + INJ Guard",
    icon: KeyRound,
    summary:
      "Deliverables pass deterministic prompt-injection firewall rules before on-chain commit, then require a matching PQ hash-chain preimage.",
    guarantee: "Neutralizes jailbreak payloads in READMEs/PRs and remains unforgeable even against future ECDSA exposure.",
    href: "/arena",
    cta: "Test in Red-Team Arena",
  },
  {
    id: "stream",
    step: "04",
    title: "Streaming Payroll & Rage-Quit",
    badge: "Sablier-Style Vesting",
    icon: Sparkles,
    summary:
      "Approved tranches split instantly or stream linearly per second, while collector payments route royalties back to ProofPass holders.",
    guarantee: "If deadlines slip or the circuit breaker trips, backers reclaim their exact pro-rata remaining escrow.",
    href: "/portfolio",
    cta: "View Live Streams",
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
  const [filter, setFilter] = useState<"all" | "open" | "building">("all");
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
  }, [publicClient, vault, userAddress, tokenAddress]);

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
          text: `Gaslessly funded ${amtStr} ${symbol} and minted ProofPassNFT!`,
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
          text: `Funded ${amtStr} ${symbol} and minted ProofPassNFT!`,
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
      const proofURI = proofUriMap[`${c.id}-${mIdx}`] || "https://github.com/stableon/demo/commit/abc1234";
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
      setTxNotice({ kind: "good", text: `Deliverable submitted for Milestone #${mIdx + 1}.`, hash: txHash });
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
        text: `Milestone #${mIdx + 1} attested with PQ preimage! Challenge window started.`,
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
        text: `Milestone #${mIdx + 1} finalized! Payroll streams & splits settled in ${symbol}.`,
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
        text: `Freeze vote recorded with ProofPass #${passId.toString()} on Milestone #${mIdx + 1}.`,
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
        text: `Campaign #${c.id.toString()} cancelled; remaining backers can Rage-Quit in Portfolio.`,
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
      if (filter === "building") return !fundingOpen;
      return true;
    });
  }, [campaigns, filter]);

  const stage = FLOW_STAGES[activeStage];
  const StageIcon = stage.icon;

  return (
    <>
      <ContractConfigBanner />
      <main className="shell">
        <section className="hero-grid">
          <div className="hero-panel">
            <div>
              <p className="eyebrow">
                <span className="dot pulse" /> {net.label} · Settlement Vault
              </p>
              <h1>Zero-Custody Escrows for Human &amp; AI Teams.</h1>
              <p className="lede">
                Stableon ProofCrowd pairs ERC-8004 Confirmation of Payee, EIP-3009 gasless funding, deterministic
                prompt-injection filtering, and post-quantum milestone releases into a single verifiable treasury.
              </p>
            </div>

            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Link href="/launch" className="btn big">
                <Rocket size={16} /> Launch Campaign
              </Link>
              <Link href="/arena" className="btn secondary big">
                <ShieldAlert size={16} /> Red-Team Arena
              </Link>
              <Link href="/passports" className="btn ghost big">
                <UserCheck size={16} /> Mint CoP Passport
              </Link>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <span className="pill">
                <Coins size={13} color="var(--cyan)" />
                Token: <strong>{symbol}</strong>
              </span>
              {isConnected && userTokenBalance !== null ? (
                <span className="pill">
                  <Wallet size={13} color="var(--good)" />
                  Balance:{" "}
                  <strong className="num">
                    {Number(formatUnits(userTokenBalance, decimals)).toLocaleString(undefined, {
                      maximumFractionDigits: 3,
                    })}{" "}
                    {symbol}
                  </strong>
                </span>
              ) : (
                <span className="pill">
                  <Wallet size={13} color="var(--text-muted)" />
                  Connect wallet to fund or attest
                </span>
              )}
            </div>
          </div>

          <div className="hero-panel">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <span className="eyebrow" style={{ margin: 0 }}>
                <Layers size={14} /> Interactive Architecture Flow
              </span>
              <span className="tag num">Step {stage.step} / 04</span>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6 }}>
              {FLOW_STAGES.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveStage(idx)}
                  style={{
                    padding: "9px 8px",
                    borderRadius: 10,
                    border: `1px solid ${activeStage === idx ? "var(--cyan)" : "var(--line)"}`,
                    background: activeStage === idx ? "rgba(96, 242, 255, 0.08)" : "rgba(255,255,255,0.02)",
                    color: activeStage === idx ? "var(--text)" : "var(--text-muted)",
                    cursor: "pointer",
                    textAlign: "left",
                    font: "inherit",
                  }}
                >
                  <div className="mono" style={{ fontSize: 11, color: activeStage === idx ? "var(--cyan)" : "var(--text-faint)" }}>
                    {item.step}
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {item.id.toUpperCase()}
                  </div>
                </button>
              ))}
            </div>

            <AnimatePresence mode="wait">
              <motion.div
                key={stage.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16 }}
                className="subcard stack"
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <StageIcon size={17} color="var(--cyan)" />
                    <strong style={{ fontSize: 15 }}>{stage.title}</strong>
                  </div>
                  <span className="status-pill info">{stage.badge}</span>
                </div>
                <p className="fine" style={{ color: "var(--text-2)" }}>
                  {stage.summary}
                </p>
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "rgba(52, 211, 153, 0.06)",
                    border: "1px solid var(--good-line)",
                    fontSize: 12.5,
                    color: "#a7f3d0",
                  }}
                >
                  <strong>Security Guarantee:</strong> {stage.guarantee}
                </div>
                <div>
                  <Link href={stage.href} className="btn secondary small">
                    {stage.cta} <ArrowRight size={13} />
                  </Link>
                </div>
              </motion.div>
            </AnimatePresence>

            <VaultFlowCanvas
              activeStage={activeStage}
              fundedRatio={campaigns[0]?.goalAmount ? Number(campaigns[0].totalFunded) / Math.max(1, Number(campaigns[0].goalAmount)) : 0.72}
              circuitBroken={campaigns.some((c) => c.circuitBreakerTripped)}
            />
          </div>
        </section>

        <section className="kpi-grid">
          <div className="kpi-box">
            <div className="kpi-label">Active Vault Campaigns</div>
            <div className="kpi-value num">{configured ? stats.count : "—"}</div>
            <div className="kpi-sub">{configured ? "Live contracts on chain" : "Set Vault address above"}</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">Escrowed Volume</div>
            <div className="kpi-value num">
              {stats.totalFundedFormatted} <span style={{ fontSize: 14, color: "var(--text-muted)" }}>{symbol}</span>
            </div>
            <div className="kpi-sub">Protected by milestone locks</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">Milestones Settled</div>
            <div className="kpi-value num" style={{ color: "var(--good)" }}>
              {stats.settledMilestones}
            </div>
            <div className="kpi-sub">Attested with PQ preimage</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">Collector Revenue</div>
            <div className="kpi-value num" style={{ color: "var(--cyan)" }}>
              {stats.totalRevenueFormatted} <span style={{ fontSize: 14, color: "var(--text-muted)" }}>{symbol}</span>
            </div>
            <div className="kpi-sub">Streamed to ProofPassNFT holders</div>
          </div>
        </section>

        <AnimatePresence>
          {txNotice && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className={`notice ${txNotice.kind}`}
            >
              <div className="row-between">
                <strong style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  {txNotice.kind === "good" ? <CheckCircle2 size={16} /> : <ShieldAlert size={16} />}
                  {txNotice.text}
                </strong>
                {txNotice.hash && (
                  <a href={txUrl(txNotice.hash)} target="_blank" rel="noreferrer" className="btn ghost small">
                    Explorer <ExternalLink size={12} />
                  </a>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <section id="campaigns" className="stack">
          <div className="page-head" style={{ alignItems: "center" }}>
            <div>
              <h2>Live Escrow Campaigns</h2>
              <p className="sub">Inspect milestone checkpoints, back builders with ProofPassNFTs, or attest deliverables.</p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <div className="net-switch" role="tablist" aria-label="Filter campaigns">
                <button type="button" aria-checked={filter === "all"} onClick={() => setFilter("all")}>
                  All ({campaigns.length})
                </button>
                <button type="button" aria-checked={filter === "open"} onClick={() => setFilter("open")}>
                  Open Backing
                </button>
                <button type="button" aria-checked={filter === "building"} onClick={() => setFilter("building")}>
                  In Delivery
                </button>
              </div>
              <motion.button
                type="button"
                className="btn secondary small"
                whileTap={{ scale: 0.96 }}
                disabled={!configured || loading}
                onClick={() => void loadCampaigns()}
              >
                <RefreshCw size={13} className={loading ? "spin" : ""} />
                {loading ? "Syncing..." : "Refresh"}
              </motion.button>
            </div>
          </div>

          {!configured ? (
            <div className="card empty">
              <ShieldCheck size={28} style={{ opacity: 0.5, marginBottom: 8 }} />
              <div style={{ fontWeight: 600, color: "var(--text)" }}>Contracts Not Configured Yet</div>
              <p className="fine" style={{ marginTop: 6 }}>
                Run <code>pnpm deploy:aevum</code> or paste your deployed ProofCrowd addresses into the Configuration bar
                above.
              </p>
            </div>
          ) : filteredCampaigns.length === 0 ? (
            <div className="card empty">
              <Rocket size={28} style={{ opacity: 0.5, marginBottom: 8 }} />
              <div style={{ fontWeight: 600, color: "var(--text)" }}>
                {campaigns.length === 0 ? "No Campaigns Deployed Yet" : "No Campaigns Match This Filter"}
              </div>
              <p className="fine" style={{ marginTop: 6 }}>
                Be the first builder team to launch a verified ProofCrowd campaign.
              </p>
              <div style={{ marginTop: 14 }}>
                <Link href="/launch" className="btn small">
                  <Rocket size={13} /> Launch First Campaign
                </Link>
              </div>
            </div>
          ) : (
            <div className="stack">
              {filteredCampaigns.map((c) => {
                const pct =
                  c.goalAmount > 0n ? Math.min(100, Number((c.totalFunded * 100n) / c.goalAmount)) : 0;
                const fundingLocked = c.nextMilestoneIndex > 0n || (c.milestones[0] && c.milestones[0].status !== 0);
                return (
                  <article key={c.id.toString()} className="card interactive stack">
                    <div className="row-between" style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <span className="tag num">Campaign #{c.id.toString()}</span>
                          {c.circuitBreakerTripped ? (
                            <span className="status-pill bad">
                              <Flame size={12} /> Circuit Breaker Tripped
                            </span>
                          ) : c.rageQuitEligible ? (
                            <span className="status-pill warn">Rage-Quit Eligible</span>
                          ) : fundingLocked ? (
                            <span className="status-pill info">
                              <Lock size={12} /> Building Phase
                            </span>
                          ) : (
                            <span className="status-pill good">Open for Backing</span>
                          )}
                        </div>
                        <h2 style={{ marginTop: 8, fontSize: 20 }}>{c.title}</h2>
                        <div className="fine mono" style={{ marginTop: 4 }}>
                          Creator {shortAddr(c.creator)} · Verifier {shortAddr(c.verifier)} · PQ Root{" "}
                          {c.pqHashChainCommitment.slice(0, 12)}…
                        </div>
                      </div>

                      <div style={{ textAlign: "right" }}>
                        <div className="total num">
                          {formatUnits(c.totalFunded, decimals)}{" "}
                          <small>
                            / {formatUnits(c.goalAmount, decimals)} {symbol}
                          </small>
                        </div>
                        <div className="fine num">{pct}% funded · {c.royaltyBps / 100}% ProofPass royalty</div>
                      </div>
                    </div>

                    <div className="progress" aria-label={`Funding progress ${pct}%`}>
                      <span style={{ width: `${pct}%` }} />
                    </div>

                    {/* Segmented Milestone Progress Strip */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: `repeat(${Math.max(1, c.milestones.length)}, minmax(0, 1fr))`,
                        gap: 6,
                      }}
                    >
                      {c.milestones.map((m, idx) => {
                        const meta = STATUS_META[m.status] ?? { label: "Unknown", tone: "info" };
                        return (
                          <div
                            key={idx}
                            style={{
                              padding: "8px 10px",
                              borderRadius: 9,
                              border: "1px solid var(--line)",
                              background:
                                m.status === 3
                                  ? "var(--good-bg)"
                                  : m.status === 4
                                    ? "var(--bad-bg)"
                                    : m.status === 2 || m.status === 1
                                      ? "var(--warn-bg)"
                                      : "rgba(255,255,255,0.02)",
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
                              <span className="num" style={{ fontWeight: 600 }}>
                                M{idx + 1} · {m.allocationBps / 100}%
                              </span>
                              <span style={{ color: `var(--${meta.tone === "info" ? "cyan" : meta.tone})` }}>
                                {meta.label}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Funding Bar (cleanly replaced by outcome bar on closed/settled campaigns) */}
                    {(() => {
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

                      if (c.cancelled || c.circuitBreakerTripped || allDone || fundingLocked) {
                        return (
                          <div
                            className="subcard"
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 10,
                            }}
                          >
                            <span className="fine">
                              {c.cancelled
                                ? "Campaign cancelled — unspent escrow is redeemable via Rage-Quit in Portfolio."
                                : c.circuitBreakerTripped
                                  ? "Circuit breaker tripped by backer quorum — Rage-Quit refunds active in Portfolio."
                                  : allDone
                                    ? "All milestones finalized & payroll distributed."
                                    : "Backing locked — Milestone 1 is already underway."}
                            </span>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                              {lastTx && net.hasExplorer && (
                                <a href={txUrl(lastTx)} target="_blank" rel="noreferrer" className="btn ghost small">
                                  On-Chain Receipt <ExternalLink size={12} />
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
                                    Cancel Campaign
                                  </button>
                                )}
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          className="subcard"
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 12,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                            <input
                              className="field"
                              style={{ width: 120 }}
                              type="number"
                              min="1"
                              step="1"
                              value={fundAmount[c.id.toString()] ?? "5"}
                              onChange={(e) => setFundAmount((prev) => ({ ...prev, [c.id.toString()]: e.target.value }))}
                              aria-label={`Fund amount in ${symbol}`}
                            />
                            <label
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 6,
                                fontSize: 13,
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
                              <Zap size={13} color="var(--cyan)" /> Gasless EIP-3009
                            </label>
                          </div>

                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                            {lastTx && net.hasExplorer && (
                              <a href={txUrl(lastTx)} target="_blank" rel="noreferrer" className="btn ghost small">
                                Receipt <ExternalLink size={12} />
                              </a>
                            )}
                            <motion.button
                              type="button"
                              className="btn"
                              whileTap={{ scale: 0.97 }}
                              disabled={!isConnected || busyKey === `fund-${c.id}`}
                              onClick={() => void handleFund(c)}
                            >
                              {busyKey === `fund-${c.id}` ? <Loader2 size={14} className="spin" /> : <Coins size={14} />}
                              {busyKey === `fund-${c.id}` ? "Minting ProofPass..." : `Back & Mint ProofPass`}
                            </motion.button>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Milestone Detail Cards */}
                    <div className="stack" style={{ gap: 10 }}>
                      {c.milestones.map((m, idx) => {
                        const isCurrent = BigInt(idx) === c.nextMilestoneIndex;
                        const isCreator = userAddress?.toLowerCase() === c.creator.toLowerCase();
                        const isVerifier = userAddress?.toLowerCase() === c.verifier.toLowerCase();
                        const meta = STATUS_META[m.status] ?? { label: "Unknown", tone: "info" };
                        return (
                          <div key={idx} className="subcard stack" style={{ gap: 10 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                <strong>
                                  Milestone {idx + 1} · {m.allocationBps / 100}% Tranche
                                </strong>
                                <span className={`status-pill ${meta.tone}`}>{meta.label}</span>
                              </div>
                              <div className="fine mono">Payroll Root {m.payrollMerkleRoot.slice(0, 12)}…</div>
                            </div>

                            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                              {m.splits.map((s, sIdx) => (
                                <span key={sIdx} className="pill">
                                  <span className="dot" />
                                  CoP <strong>@{s.handle}</strong> ({s.shareBps / 100}%
                                  {s.vestingDuration > 0n ? ` · ${s.vestingDuration.toString()}s stream` : " · instant"})
                                </span>
                              ))}
                            </div>

                            {m.proofURI && (
                              <div className="fine mono">
                                Proof URI: {m.proofURI} · Hash {m.deliverableHash.slice(0, 14)}…
                              </div>
                            )}

                            {isCurrent && (
                              <div className="stack" style={{ gap: 8 }}>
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
                                      {busyKey === `submit-${c.id}-${idx}` ? (
                                        <Loader2 size={13} className="spin" />
                                      ) : (
                                        <ShieldCheck size={13} />
                                      )}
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
                                      {busyKey === `attest-${c.id}-${idx}` ? (
                                        <Loader2 size={13} className="spin" />
                                      ) : (
                                        <KeyRound size={13} />
                                      )}
                                      Attest with PQ Preimage
                                    </button>
                                  </div>
                                )}

                                {m.status === 2 && (
                                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                                    <span className="fine">
                                      Unlocks at {new Date(Number(m.unlocksAt) * 1000).toLocaleString()}
                                    </span>
                                    <button
                                      type="button"
                                      className="btn small"
                                      disabled={busyKey === `finalize-${c.id}-${idx}`}
                                      onClick={() => void handleFinalizeMilestone(c, idx)}
                                    >
                                      {busyKey === `finalize-${c.id}-${idx}` ? (
                                        <Loader2 size={13} className="spin" />
                                      ) : (
                                        <CheckCircle2 size={13} />
                                      )}
                                      Finalize Milestone &amp; Release Payroll
                                    </button>
                                  </div>
                                )}

                                {(m.status === 1 || m.status === 2) && !c.circuitBreakerTripped && (
                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "space-between",
                                      flexWrap: "wrap",
                                      gap: 8,
                                      paddingTop: 6,
                                      borderTop: "1px dashed var(--line)",
                                    }}
                                  >
                                    <span className="fine num">
                                      Backer Freeze Quorum:{" "}
                                      <strong>
                                        {formatUnits(m.disputeVotesAmount, decimals)} /{" "}
                                        {formatUnits((c.activeStakeAmount * 2000n) / 10000n, decimals)} {symbol} (20%)
                                      </strong>
                                    </span>
                                    {userPassByCampaign[c.id.toString()] !== undefined && (
                                      <button
                                        type="button"
                                        className="btn danger small"
                                        disabled={busyKey === `freeze-${c.id}-${idx}`}
                                        onClick={() => void handleVoteFreeze(c, idx, userPassByCampaign[c.id.toString()])}
                                      >
                                        {busyKey === `freeze-${c.id}-${idx}` ? (
                                          <Loader2 size={13} className="spin" />
                                        ) : (
                                          <Flame size={13} />
                                        )}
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
