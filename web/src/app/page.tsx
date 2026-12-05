"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  erc20Abi,
  proofCrowdVaultAbi,
  receiveWithAuthorizationTypes,
  tusd8Domain,
  authorizationWindow,
  txUrl,
} from "@aevum-kit/aevum";
import { formatUnits, keccak256, parseUnits, stringToHex, toHex, type Address, type Hex } from "viem";
import { useAccount, usePublicClient, useSignTypedData, useWriteContract } from "wagmi";
import { ContractConfigBanner } from "@/components/ContractConfigBanner";
import { useToken } from "@/components/useToken";
import { explain } from "@/lib/errors";
import { useNetwork } from "@/lib/network";
import { hashDeliverable } from "@/lib/security";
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

const STATUS_LABEL = ["Pending", "Submitted", "In Challenge Window", "Finalized", "Frozen"];

export default function CampaignsPage() {
  const { net } = useNetwork();
  const { vault, configured } = useProofCrowdAddresses();
  const { address: userAddress, isConnected } = useAccount();
  const publicClient = usePublicClient({ chainId: net.chain.id });
  const { writeContractAsync } = useWriteContract();
  const { signTypedDataAsync } = useSignTypedData();
  const { address: tokenAddress, decimals, symbol } = useToken();

  const [campaigns, setCampaigns] = useState<CampaignView[]>([]);
  const [loading, setLoading] = useState(false);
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
      const list: CampaignView[] = [];
      for (let i = 1; i <= count; i++) {
        const cid = BigInt(i);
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
        const milestones: MilestoneView[] = [];
        for (let m = 0; m < Number(c.milestoneCount); m++) {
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
          milestones.push({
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
          });
        }
        list.push({
          id: c.id,
          title: c.title,
          creator: c.creator,
          verifier: c.verifier,
          goalAmount: c.goalAmount,
          totalFunded: c.totalFunded,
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
        });
      }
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
      const amtStr = fundAmount[c.id.toString()] || "10";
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

      // Run AI Verifier Firewall preview check first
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
        throw new Error("Enter the 32-byte Post-Quantum Hash-Chain preimage for this milestone.");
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
        text: `Milestone #${mIdx + 1} finalized! Payroll streams & instant splits distributed in ${symbol}.`,
        hash: txHash,
      });
      await loadCampaigns();
    } catch (err) {
      setTxNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">QDay Aevum · Zero-Custody Crowdfunding & Payroll</p>
          <h1>Anti-Rug Crowdfunding for Humans & AI Agents</h1>
          <p className="lede">
            Fund milestone campaigns in <code>{symbol}</code>, mint a liquid <code>ProofPass</code> Digital Ownership NFT
            for post-launch royalties, and enforce Post-Quantum hash-chain gates with ERC-8004 Confirmation of Payee.
          </p>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          {userTokenBalance !== null && (
            <span className="pill">
              <span className="dot" />
              Balance: <strong className="mono">{formatUnits(userTokenBalance, decimals)}</strong> {symbol}
            </span>
          )}
          {configured && (
            <button type="button" className="btn secondary" onClick={() => void loadCampaigns()} disabled={loading}>
              {loading ? "Refreshing…" : "Refresh"}
            </button>
          )}
          <Link href="/launch" className="btn">
            + Launch Campaign
          </Link>
        </div>
      </div>

      <section className="card">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 16 }}>
          <div>
            <div className="eyebrow" style={{ marginBottom: 4 }}>1 · Identity & CoP</div>
            <div style={{ fontWeight: 600 }}>ERC-8004 Passports</div>
            <p className="fine" style={{ marginTop: 4 }}>
              Builders, AI agents & verifiers bind ASCII handles to wallets on-chain to stop homoglyph spoofing.
            </p>
          </div>
          <div>
            <div className="eyebrow" style={{ marginBottom: 4 }}>2 · Digital Ownership</div>
            <div style={{ fontWeight: 600 }}>ProofPass NFTs</div>
            <p className="fine" style={{ marginTop: 4 }}>
              Fund in {symbol} (or gasless EIP-3009) to mint a transferable NFT earning post-launch revenue shares.
            </p>
          </div>
          <div>
            <div className="eyebrow" style={{ marginBottom: 4 }}>3 · Quantum-Safe Gate</div>
            <div style={{ fontWeight: 600 }}>Hash-Chain & Firewall</div>
            <p className="fine" style={{ marginTop: 4 }}>
              Milestones unlock sequentially via Keccak preimages, AI injection checks, and velocity cooldowns.
            </p>
          </div>
          <div>
            <div className="eyebrow" style={{ marginBottom: 4 }}>4 · Zero-Rug Safety</div>
            <div style={{ fontWeight: 600 }}>Streaming & Rage-Quit</div>
            <p className="fine" style={{ marginTop: 4 }}>
              Verified tranches stream to workers; missed deadlines or freezes let backers reclaim unspent {symbol}.
            </p>
          </div>
        </div>
      </section>

      <ContractConfigBanner />

      {txNotice && (
        <div className={`notice ${txNotice.kind}`}>
          <div className="row-between">
            <strong>{txNotice.text}</strong>
            {txNotice.hash && net.hasExplorer && (
              <a href={txUrl(txNotice.hash)} target="_blank" rel="noreferrer" className="mono">
                View on Explorer ↗
              </a>
            )}
          </div>
        </div>
      )}

      {!configured ? (
        <div className="card">
          <h2>Deploy or Connect Contracts to Start</h2>
          <p className="sub">
            Deploy <code>ERC8004Registry</code>, <code>ProofPassNFT</code>, and <code>ProofCrowdVault</code> via{" "}
            <code>pnpm deploy:aevum</code> (or Foundry) and paste their addresses above or in{" "}
            <code>web/.env.local</code>.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
            <Link href="/arena" className="btn secondary">
              Try Offline AI Firewall & CoP Red-Team Arena →
            </Link>
          </div>
        </div>
      ) : loading ? (
        <div className="card">Loading campaigns from {net.label}…</div>
      ) : campaigns.length === 0 ? (
        <div className="card empty">
          <p>No campaigns deployed on this vault yet.</p>
          <div style={{ marginTop: 14 }}>
            <Link href="/launch" className="btn">
              Launch the First ProofCrowd Campaign
            </Link>
          </div>
        </div>
      ) : (
        <div className="stack">
          {campaigns.map((c) => {
            const pct =
              c.goalAmount > 0n
                ? Math.min(100, Number((c.totalFunded * 100n) / c.goalAmount))
                : 0;
            return (
              <section key={c.id.toString()} className="card">
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12 }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      <h2 style={{ fontSize: 22 }}>
                        #{c.id.toString()} · {c.title}
                      </h2>
                      <span className={`status-pill ${c.circuitBreakerTripped || c.cancelled ? "warn" : "good"}`}>
                        {c.circuitBreakerTripped
                          ? "Circuit Breaker Tripped"
                          : c.cancelled
                            ? "Cancelled"
                            : c.rageQuitEligible
                              ? "Rage-Quit Open"
                              : "Active Escrow"}
                      </span>
                      <span className="pill">{c.royaltyBps / 100}% Backer Revenue Share</span>
                    </div>
                    <p className="fine mono" style={{ marginTop: 6 }}>
                      Creator: {c.creator} · Verifier: {c.verifier} · PQ Root: {c.pqHashChainCommitment.slice(0, 14)}…
                    </p>
                  </div>

                  <div style={{ textAlign: "right" }}>
                    <div className="total num">
                      {formatUnits(c.totalFunded, decimals)}{" "}
                      <small>
                        / {formatUnits(c.goalAmount, decimals)} {symbol}
                      </small>
                    </div>
                    <div className="fine">
                      Released: {formatUnits(c.totalReleased, decimals)} {symbol} · Revenue:{" "}
                      {formatUnits(c.totalRevenueCollected, decimals)} {symbol}
                    </div>
                  </div>
                </div>

                <div className="progress" style={{ marginTop: 14 }}>
                  <span style={{ width: `${pct}%` }} />
                </div>

                {/* Fund Box */}
                <div
                  style={{
                    marginTop: 18,
                    padding: 16,
                    borderRadius: 12,
                    border: "1px solid var(--line)",
                    background: "var(--bg)",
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
                      style={{ width: 130 }}
                      type="number"
                      min="1"
                      step="1"
                      placeholder="10"
                      value={fundAmount[c.id.toString()] ?? "10"}
                      onChange={(e) =>
                        setFundAmount((prev) => ({ ...prev, [c.id.toString()]: e.target.value }))
                      }
                    />
                    <span className="mono">{symbol}</span>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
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
                  <button
                    type="button"
                    className="btn"
                    disabled={!isConnected || busyKey === `fund-${c.id}`}
                    onClick={() => handleFund(c)}
                  >
                    {busyKey === `fund-${c.id}` ? "Minting ProofPass…" : "Fund & Mint ProofPass NFT"}
                  </button>
                </div>

                {/* Milestones */}
                <div style={{ marginTop: 20, display: "grid", gap: 12 }}>
                  {c.milestones.map((m, idx) => {
                    const isCurrent = BigInt(idx) === c.nextMilestoneIndex;
                    const isCreator = userAddress?.toLowerCase() === c.creator.toLowerCase();
                    const isVerifier = userAddress?.toLowerCase() === c.verifier.toLowerCase();
                    return (
                      <div
                        key={idx}
                        style={{
                          padding: 16,
                          borderRadius: 12,
                          border: "1px solid var(--line-strong)",
                          background: "var(--surface-2)",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                          <div>
                            <strong>
                              Milestone {idx + 1} ({m.allocationBps / 100}% tranche)
                            </strong>{" "}
                            <span className="tag">{STATUS_LABEL[m.status] ?? "Unknown"}</span>
                          </div>
                          <div className="fine mono">
                            Merkle Payroll Root: {m.payrollMerkleRoot.slice(0, 12)}…
                          </div>
                        </div>

                        {/* Contributor splits */}
                        <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: 8 }}>
                          {m.splits.map((s, sIdx) => (
                            <span key={sIdx} className="pill">
                              <span className="dot" />
                              CoP: <strong>@{s.handle}</strong> ({s.shareBps / 100}%
                              {s.vestingDuration > 0n ? ` · ${s.vestingDuration.toString()}s stream` : " · instant"})
                            </span>
                          ))}
                        </div>

                        {m.proofURI && (
                          <div className="fine mono" style={{ marginTop: 8 }}>
                            Deliverable Proof: {m.proofURI} (hash: {m.deliverableHash.slice(0, 14)}…)
                          </div>
                        )}

                        {isCurrent && (
                          <div style={{ marginTop: 12, display: "grid", gap: 8 }}>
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
                                  style={{ flex: "1 1 220px" }}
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
                                  onClick={() => handleSubmitDeliverable(c, idx)}
                                >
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
                                  onClick={() => handleAttestMilestone(c, idx, m.deliverableHash)}
                                >
                                  Attest & Reveal PQ Preimage
                                </button>
                              </div>
                            )}

                            {m.status === 2 && (
                              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                                <span className="fine">
                                  Challenge window ends at unix {m.unlocksAt.toString()}
                                </span>
                                <button
                                  type="button"
                                  className="btn small"
                                  disabled={busyKey === `finalize-${c.id}-${idx}`}
                                  onClick={() => handleFinalizeMilestone(c, idx)}
                                >
                                  Finalize & Release Payroll
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
