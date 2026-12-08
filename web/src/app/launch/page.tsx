"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Layers,
  Loader2,
  Plus,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  Wand2,
} from "lucide-react";
import { keccak256, parseUnits, stringToHex, type Address, type Hex } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { erc8004RegistryAbi, proofCrowdVaultAbi, txUrl } from "@aevum-kit/aevum";
import { ContractConfigBanner } from "@/components/ContractConfigBanner";
import { useToken } from "@/components/useToken";
import { explain } from "@/lib/errors";
import { useNetwork } from "@/lib/network";
import { buildPayrollMerkleClient, generatePqHashChainClient } from "@/lib/security";
import { useProofCrowdAddresses } from "@/lib/useAddresses";

interface SplitDraft {
  wallet: string;
  handle: string;
  role: string;
  shareBps: number;
  vestingDuration: number;
}

interface MilestoneDraft {
  allocationBps: number;
  daysFromNow: number;
  specText: string;
  splits: SplitDraft[];
}

interface CopCheckItem {
  label: string;
  matched: boolean;
  detail: string;
}

export default function LaunchCampaignPage() {
  const { net } = useNetwork();
  const { registry, vault, configured } = useProofCrowdAddresses();
  const { address: userAddress, isConnected } = useAccount();
  const publicClient = usePublicClient({ chainId: net.chain.id });
  const { writeContractAsync } = useWriteContract();
  const { decimals, symbol } = useToken();

  const [title, setTitle] = useState("Autonomous SDK & AI Oracle");
  const [verifier, setVerifier] = useState("");
  const [goalAmount, setGoalAmount] = useState("25");
  const [royaltyPct, setRoyaltyPct] = useState("15");
  const [fundingDays, setFundingDays] = useState("7");
  const [challengeSeconds, setChallengeSeconds] = useState("60");
  const [cooldownSeconds, setCooldownSeconds] = useState("90");

  const [milestones, setMilestones] = useState<MilestoneDraft[]>([
    {
      allocationBps: 4000,
      daysFromNow: 14,
      specText: "Core smart contracts + Foundry test suite passing",
      splits: [{ wallet: "", handle: "", role: "Lead Solidity", shareBps: 10000, vestingDuration: 0 }],
    },
    {
      allocationBps: 6000,
      daysFromNow: 30,
      specText: "Live Aevum API + MCP server deployment",
      splits: [{ wallet: "", handle: "", role: "Fullstack + AI Agent", shareBps: 10000, vestingDuration: 600 }],
    },
  ]);

  const [pqBundle, setPqBundle] = useState<ReturnType<typeof generatePqHashChainClient> | null>(null);
  const [merkleRoots, setMerkleRoots] = useState<Hex[]>([]);
  const [copChecks, setCopChecks] = useState<CopCheckItem[] | null>(null);
  const [copBusy, setCopBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "good" | "bad"; text: string; hash?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedPreimage, setCopiedPreimage] = useState<number | null>(null);

  const totalAllocationBps = useMemo(
    () => milestones.reduce((acc, m) => acc + Number(m.allocationBps || 0), 0),
    [milestones],
  );
  const allocationValid = totalAllocationBps === 10000;

  function autoFillMyWallet() {
    if (!userAddress) return;
    if (!verifier) setVerifier(userAddress);
    setMilestones((prev) =>
      prev.map((m) => ({
        ...m,
        splits: m.splits.map((s) => ({
          ...s,
          wallet: s.wallet || userAddress,
        })),
      })),
    );
  }

  function addMilestone() {
    setMilestones((prev) => [
      ...prev,
      {
        allocationBps: 0,
        daysFromNow: 45,
        specText: "Additional milestone deliverable",
        splits: [
          {
            wallet: userAddress ?? "",
            handle: prev[0]?.splits[0]?.handle ?? "",
            role: "Protocol Contributor",
            shareBps: 10000,
            vestingDuration: 0,
          },
        ],
      },
    ]);
    setPqBundle(null);
    setMerkleRoots([]);
  }

  function removeMilestone(idx: number) {
    if (milestones.length <= 1) return;
    setMilestones((prev) => prev.filter((_, i) => i !== idx));
    setPqBundle(null);
    setMerkleRoots([]);
  }

  function addSplit(mIdx: number) {
    setMilestones((prev) =>
      prev.map((item, i) =>
        i === mIdx
          ? {
              ...item,
              splits: [
                ...item.splits,
                { wallet: "", handle: "", role: "Contributor", shareBps: 0, vestingDuration: 0 },
              ],
            }
          : item,
      ),
    );
    setMerkleRoots([]);
  }

  function removeSplit(mIdx: number, sIdx: number) {
    setMilestones((prev) =>
      prev.map((item, i) =>
        i === mIdx && item.splits.length > 1
          ? { ...item, splits: item.splits.filter((_, j) => j !== sIdx) }
          : item,
      ),
    );
    setMerkleRoots([]);
  }

  function generateSecurityBundles() {
    const pq = generatePqHashChainClient(milestones.length);
    setPqBundle(pq);
    const roots = milestones.map((m, idx) => {
      const entries = m.splits.map((s, sIdx) => ({
        wallet: (s.wallet || userAddress || "0x0000000000000000000000000000000000000001") as Address,
        role: s.role,
        shareBps: s.shareBps,
        salt: keccak256(stringToHex(`salt-${idx}-${sIdx}-${Date.now()}`)),
      }));
      return buildPayrollMerkleClient(entries).root;
    });
    setMerkleRoots(roots);
  }

  async function runPreFlightCop() {
    if (!publicClient || !registry) {
      setCopChecks([{ label: "Registry", matched: false, detail: "Configure ERC8004Registry address first." }]);
      return;
    }
    setCopBusy(true);
    try {
      const items: CopCheckItem[] = [];
      for (let i = 0; i < milestones.length; i++) {
        for (const s of milestones[i].splits) {
          const [matched, , rep, , , reason] = await publicClient.readContract({
            address: registry,
            abi: erc8004RegistryAbi,
            functionName: "verifyPayee",
            args: [(s.wallet || "0x0000000000000000000000000000000000000000") as Address, s.handle],
          });
          items.push({
            label: `M${i + 1} @${s.handle || "unset"}`,
            matched,
            detail: matched ? `Verified CoP · Rep ${Number(rep) / 100}%` : reason || "Wallet & handle mismatch",
          });
        }
      }
      setCopChecks(items);
    } finally {
      setCopBusy(false);
    }
  }

  async function handleLaunch(e: React.FormEvent) {
    e.preventDefault();
    if (!vault || !publicClient) return;
    setBusy(true);
    setNotice(null);
    try {
      if (!allocationValid) {
        throw new Error(`Milestone allocations sum to ${totalAllocationBps} bps; must equal 10000 bps (100%).`);
      }
      const activePq = pqBundle ?? generatePqHashChainClient(milestones.length);
      if (!pqBundle) setPqBundle(activePq);

      const now = Math.floor(Date.now() / 1000);
      const roots =
        merkleRoots.length === milestones.length
          ? merkleRoots
          : milestones.map((m, idx) =>
              buildPayrollMerkleClient(
                m.splits.map((s, sIdx) => ({
                  wallet: s.wallet as Address,
                  role: s.role,
                  shareBps: s.shareBps,
                  salt: keccak256(stringToHex(`salt-${idx}-${sIdx}`)),
                })),
              ).root,
            );
      if (merkleRoots.length !== milestones.length) setMerkleRoots(roots);

      const txHash = await writeContractAsync({
        address: vault,
        abi: proofCrowdVaultAbi,
        functionName: "createCampaign",
        args: [
          {
            title,
            verifier: verifier as Address,
            goalAmount: parseUnits(goalAmount, decimals),
            royaltyBps: Math.round(Number(royaltyPct) * 100),
            fundingDeadline: BigInt(now + Number(fundingDays) * 86400),
            challengeWindow: BigInt(Number(challengeSeconds)),
            minMilestoneCooldown: BigInt(Number(cooldownSeconds)),
            metadataHash: keccak256(stringToHex(title)),
            pqHashChainCommitment: activePq.rootCommitment,
          },
          milestones.map((m, idx) => ({
            allocationBps: m.allocationBps,
            deadline: BigInt(now + m.daysFromNow * 86400),
            specHash: keccak256(stringToHex(m.specText)),
            payrollMerkleRoot: roots[idx],
            splits: m.splits.map((s) => ({
              wallet: s.wallet as Address,
              handle: s.handle,
              shareBps: s.shareBps,
              vestingDuration: BigInt(s.vestingDuration),
            })),
          })),
        ],
        type: "legacy",
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      setNotice({
        kind: "good",
        text: "Campaign deployed on-chain! Copy and store your Post-Quantum milestone preimages from the right panel.",
        hash: txHash,
      });
    } catch (err) {
      setNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusy(false);
    }
  }

  async function copyPreimage(idx: number, val: Hex) {
    await navigator.clipboard.writeText(val);
    setCopiedPreimage(idx);
    setTimeout(() => setCopiedPreimage((cur) => (cur === idx ? null : cur)), 1600);
  }

  return (
    <>
      <ContractConfigBanner />
      <main className="shell">
        <div className="page-head">
          <div>
            <p className="eyebrow">
              <Rocket size={14} /> Zero-Custody Campaign Studio
            </p>
            <h1>Launch a ProofCrowd Campaign</h1>
            <p className="lede">
              Configure milestone tranches, lock Confirmation-of-Payee contributor splits upfront, commit a Post-Quantum
              hash ladder, and deploy directly to ProofCrowdVault.
            </p>
          </div>
          {isConnected && (
            <motion.button type="button" className="btn secondary" whileTap={{ scale: 0.97 }} onClick={autoFillMyWallet}>
              <Wand2 size={14} /> Auto-Fill My Wallet
            </motion.button>
          )}
        </div>

        <AnimatePresence>
          {notice && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className={`notice ${notice.kind}`}
            >
              <div className="row-between">
                <strong style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  {notice.kind === "good" ? <CheckCircle2 size={16} /> : <ShieldAlert size={16} />}
                  {notice.text}
                </strong>
                {notice.hash && net.hasExplorer && (
                  <a href={txUrl(notice.hash)} target="_blank" rel="noreferrer" className="btn ghost small">
                    Explorer <ExternalLink size={12} />
                  </a>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="split-pane">
          <form onSubmit={handleLaunch} className="stack">
            <section className="card stack">
              <div>
                <h2>1. Campaign &amp; Guardrail Parameters</h2>
                <p className="sub">Define your funding cap, ProofPass collector royalty, and dispute timings.</p>
              </div>

              <label className="field-label">
                Campaign Title
                <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} required />
              </label>

              <div className="grid-2">
                <label className="field-label">
                  Verifier Wallet (Human / AI Agent)
                  <input
                    className="field"
                    value={verifier}
                    onChange={(e) => setVerifier(e.target.value)}
                    placeholder="0x... (can click Auto-Fill for testing)"
                    required
                  />
                </label>
                <label className="field-label">
                  Funding Goal ({symbol})
                  <input
                    className="field"
                    type="number"
                    min="1"
                    step="0.01"
                    value={goalAmount}
                    onChange={(e) => setGoalAmount(e.target.value)}
                    required
                  />
                </label>
              </div>

              <div className="grid-2">
                <label className="field-label">
                  ProofPass Royalty Share (%)
                  <input
                    className="field"
                    type="number"
                    min="0"
                    max="50"
                    value={royaltyPct}
                    onChange={(e) => setRoyaltyPct(e.target.value)}
                  />
                </label>
                <label className="field-label">
                  Funding Window (Days)
                  <input
                    className="field"
                    type="number"
                    min="1"
                    value={fundingDays}
                    onChange={(e) => setFundingDays(e.target.value)}
                  />
                </label>
                <label className="field-label">
                  Challenge Window (Seconds)
                  <input
                    className="field"
                    type="number"
                    min="0"
                    value={challengeSeconds}
                    onChange={(e) => setChallengeSeconds(e.target.value)}
                  />
                </label>
                <label className="field-label">
                  Velocity Cooldown (Seconds)
                  <input
                    className="field"
                    type="number"
                    min="0"
                    value={cooldownSeconds}
                    onChange={(e) => setCooldownSeconds(e.target.value)}
                  />
                </label>
              </div>
            </section>

            <section className="card stack">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div>
                  <h2>2. Milestone Tranches &amp; CoP Splits</h2>
                  <p className="sub">All milestone allocations must total exactly 10,000 bps (100%).</p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className={`status-pill ${allocationValid ? "good" : "warn"}`}>
                    {totalAllocationBps / 100}% Allocated
                  </span>
                  <button type="button" className="btn secondary small" onClick={addMilestone}>
                    <Plus size={13} /> Add Milestone
                  </button>
                </div>
              </div>

              <div className="stack">
                {milestones.map((m, mIdx) => (
                  <div key={mIdx} className="subcard stack">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <strong>
                        Milestone #{mIdx + 1} · {m.allocationBps / 100}% Tranche
                      </strong>
                      {milestones.length > 1 && (
                        <button type="button" className="btn ghost small" onClick={() => removeMilestone(mIdx)}>
                          <Trash2 size={13} /> Remove
                        </button>
                      )}
                    </div>

                    <div className="grid-2">
                      <label className="field-label">
                        Allocation (bps, 10000 = 100%)
                        <input
                          className="field"
                          type="number"
                          value={m.allocationBps}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            setMilestones((prev) =>
                              prev.map((item, i) => (i === mIdx ? { ...item, allocationBps: v } : item)),
                            );
                          }}
                        />
                      </label>
                      <label className="field-label">
                        Deadline (Days from Launch)
                        <input
                          className="field"
                          type="number"
                          min="1"
                          value={m.daysFromNow}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            setMilestones((prev) =>
                              prev.map((item, i) => (i === mIdx ? { ...item, daysFromNow: v } : item)),
                            );
                          }}
                        />
                      </label>
                    </div>

                    <label className="field-label">
                      Deliverable Specification Hash Input
                      <input
                        className="field"
                        value={m.specText}
                        onChange={(e) => {
                          const v = e.target.value;
                          setMilestones((prev) =>
                            prev.map((item, i) => (i === mIdx ? { ...item, specText: v } : item)),
                          );
                        }}
                      />
                    </label>

                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 8,
                        marginTop: 4,
                      }}
                    >
                      <span className="fine">
                        Contributor Splits (sum:{" "}
                        <strong
                          className="num"
                          style={{
                            color:
                              m.splits.reduce((a, b) => a + Number(b.shareBps || 0), 0) === 10000
                                ? "var(--good)"
                                : "var(--warn)",
                          }}
                        >
                          {m.splits.reduce((a, b) => a + Number(b.shareBps || 0), 0)} / 10000 bps
                        </strong>
                        )
                      </span>
                      <button type="button" className="btn ghost small" onClick={() => addSplit(mIdx)}>
                        <Plus size={12} /> Add Split
                      </button>
                    </div>

                    {m.splits.map((s, sIdx) => (
                      <div key={sIdx} className="stack" style={{ gap: 8, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--line)" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span className="fine">Split #{sIdx + 1}</span>
                          {m.splits.length > 1 && (
                            <button type="button" className="btn ghost small" onClick={() => removeSplit(mIdx, sIdx)}>
                              <Trash2 size={12} /> Remove
                            </button>
                          )}
                        </div>
                        <div className="grid-2">
                        <label className="field-label">
                          Contributor Wallet
                          <input
                            className="field"
                            value={s.wallet}
                            placeholder="0x..."
                            required
                            onChange={(e) => {
                              const v = e.target.value;
                              setMilestones((prev) =>
                                prev.map((item, i) =>
                                  i === mIdx
                                    ? {
                                        ...item,
                                        splits: item.splits.map((sp, j) => (j === sIdx ? { ...sp, wallet: v } : sp)),
                                      }
                                    : item,
                                ),
                              );
                            }}
                          />
                        </label>
                        <label className="field-label">
                          ERC-8004 Handle (without @)
                          <input
                            className="field"
                            value={s.handle}
                            placeholder="alice_dev"
                            required
                            onChange={(e) => {
                              const v = e.target.value;
                              setMilestones((prev) =>
                                prev.map((item, i) =>
                                  i === mIdx
                                    ? {
                                        ...item,
                                        splits: item.splits.map((sp, j) => (j === sIdx ? { ...sp, handle: v } : sp)),
                                      }
                                    : item,
                                ),
                              );
                            }}
                          />
                        </label>
                        <label className="field-label">
                          Payroll Share (bps)
                          <input
                            className="field"
                            type="number"
                            value={s.shareBps}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              setMilestones((prev) =>
                                prev.map((item, i) =>
                                  i === mIdx
                                    ? {
                                        ...item,
                                        splits: item.splits.map((sp, j) => (j === sIdx ? { ...sp, shareBps: v } : sp)),
                                      }
                                    : item,
                                ),
                              );
                            }}
                          />
                        </label>
                        <label className="field-label">
                          Stream Duration (sec, 0 = instant)
                          <input
                            className="field"
                            type="number"
                            min="0"
                            value={s.vestingDuration}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              setMilestones((prev) =>
                                prev.map((item, i) =>
                                  i === mIdx
                                    ? {
                                        ...item,
                                        splits: item.splits.map((sp, j) =>
                                          j === sIdx ? { ...sp, vestingDuration: v } : sp,
                                        ),
                                      }
                                    : item,
                                ),
                              );
                            }}
                          />
                        </label>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </section>

            <div className="card" style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button type="button" className="btn secondary" disabled={copBusy} onClick={() => void runPreFlightCop()}>
                  {copBusy ? <Loader2 size={14} className="spin" /> : <UserCheck size={14} />}
                  Pre-Flight CoP Check
                </button>
                <button type="button" className="btn secondary" onClick={generateSecurityBundles}>
                  <KeyRound size={14} /> Generate PQ + Merkle Root
                </button>
              </div>
              <motion.button
                type="submit"
                className="btn big"
                whileTap={{ scale: 0.97 }}
                disabled={!isConnected || !configured || !allocationValid || busy}
              >
                {busy ? <Loader2 size={16} className="spin" /> : <Rocket size={16} />}
                {busy ? "Deploying Escrow..." : "Launch Campaign On-Chain"}
              </motion.button>
            </div>
          </form>

          <aside className="stack" style={{ position: "sticky", top: 82 }}>
            <div className="card stack">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h2>
                  <Layers size={16} color="var(--cyan)" /> Live Campaign Blueprint
                </h2>
                <span className={`status-pill ${allocationValid ? "good" : "warn"}`}>
                  {allocationValid ? "Valid Splits" : "Check Bps"}
                </span>
              </div>

              <div className="subcard stack" style={{ gap: 8 }}>
                <div style={{ fontWeight: 600, fontSize: 16 }}>{title || "Untitled Campaign"}</div>
                <div className="kpi-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                  <div>
                    <div className="kpi-label">Target Goal</div>
                    <div className="num" style={{ fontSize: 19, fontWeight: 700, marginTop: 3 }}>
                      {goalAmount || "0"} {symbol}
                    </div>
                  </div>
                  <div>
                    <div className="kpi-label">ProofPass Royalty</div>
                    <div className="num" style={{ fontSize: 19, fontWeight: 700, marginTop: 3, color: "var(--cyan)" }}>
                      {royaltyPct || "0"}%
                    </div>
                  </div>
                </div>
                <div className="fine">
                  {milestones.length} milestone tranche{milestones.length === 1 ? "" : "s"} · {challengeSeconds}s
                  challenge window · {cooldownSeconds}s velocity cooldown
                </div>
              </div>

              <div className="subcard stack" style={{ gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <UserCheck size={14} color="var(--cyan)" /> CoP Pre-Flight Status
                  </strong>
                  <span className="tag">{copChecks ? "Checked" : "Pending"}</span>
                </div>
                {copChecks ? (
                  <div className="stack" style={{ gap: 6 }}>
                    {copChecks.map((item, i) => (
                      <div
                        key={i}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                          fontSize: 12.5,
                        }}
                      >
                        <span className="mono">{item.label}</span>
                        <span className={`status-pill ${item.matched ? "good" : "bad"}`}>{item.detail}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="fine">
                    Click &ldquo;Pre-Flight CoP Check&rdquo; to confirm all contributor handles match their wallets in
                    ERC8004Registry before spending gas.
                  </p>
                )}
              </div>

              <div className="subcard stack" style={{ gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <ShieldCheck size={14} color="var(--good)" /> Cryptographic Security Bundle
                  </strong>
                  <span className="tag">{pqBundle ? "Generated" : "Auto on launch"}</span>
                </div>
                {pqBundle ? (
                  <div className="stack" style={{ gap: 8 }}>
                    <div className="fine mono">
                      PQ Root Commitment: <span style={{ color: "var(--cyan)" }}>{pqBundle.rootCommitment.slice(0, 20)}…</span>
                    </div>
                    {pqBundle.milestonePreimages.map((pre, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                          padding: "8px 10px",
                          borderRadius: 8,
                          background: "var(--surface-2)",
                          border: "1px solid var(--line)",
                        }}
                      >
                        <div className="mono" style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis" }}>
                          M{idx + 1}: {pre.slice(0, 18)}…
                        </div>
                        <button type="button" className="btn ghost small" onClick={() => void copyPreimage(idx, pre)}>
                          {copiedPreimage === idx ? <Check size={12} /> : <Copy size={12} />}
                          {copiedPreimage === idx ? "Copied" : "Copy"}
                        </button>
                      </div>
                    ))}
                    {merkleRoots.length > 0 && (
                      <div className="fine mono">
                        Merkle Roots: {merkleRoots.map((r, i) => `M${i + 1}:${r.slice(0, 10)}…`).join(" · ")}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="fine">
                    Click &ldquo;Generate PQ + Merkle Root&rdquo; now to inspect and save your Post-Quantum hash-chain
                    preimages ahead of deployment.
                  </p>
                )}
              </div>
            </div>
          </aside>
        </div>
      </main>
    </>
  );
}
