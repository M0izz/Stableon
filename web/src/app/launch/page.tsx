"use client";

import { useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Loader2, Plus, Trash2, Wand2 } from "lucide-react";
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
      specText: "Core smart contracts and passing Foundry test suite",
      splits: [{ wallet: "", handle: "", role: "Lead Solidity", shareBps: 10000, vestingDuration: 0 }],
    },
    {
      allocationBps: 6000,
      daysFromNow: 30,
      specText: "Live Aevum API and MCP server deployment",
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
            detail: matched ? `Verified (${Number(rep) / 100}% rep)` : reason || "Wallet mismatch",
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
        text: "Campaign deployed on-chain. Save your Post-Quantum milestone preimages from the blueprint panel.",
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
            <h1>Launch a ProofCrowd Campaign</h1>
            <p className="lede">
              Define milestone tranches, verify contributor handles with Confirmation of Payee, commit a post-quantum
              hash chain, and deploy an escrow campaign on {net.label}.
            </p>
          </div>
          {isConnected && (
            <button type="button" className="btn secondary" onClick={autoFillMyWallet}>
              <Wand2 size={14} /> Auto-fill my wallet
            </button>
          )}
        </div>

        {notice && (
          <div className={`notice ${notice.kind}`}>
            <div className="row-between">
              <strong>{notice.text}</strong>
              {notice.hash && net.hasExplorer && (
                <a href={txUrl(notice.hash)} target="_blank" rel="noreferrer" className="btn ghost small">
                  Receipt <ExternalLink size={12} />
                </a>
              )}
            </div>
          </div>
        )}

        <div className="split-pane">
          <form onSubmit={handleLaunch} className="stack">
            <section className="card stack">
              <div>
                <h2>Campaign &amp; Guardrail Parameters</h2>
                <p className="sub">Set funding target, ProofPass royalty share, and challenge periods.</p>
              </div>

              <label className="field-label">
                Campaign title
                <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} required />
              </label>

              <div className="grid-2">
                <label className="field-label">
                  Verifier wallet
                  <input
                    className="field"
                    value={verifier}
                    onChange={(e) => setVerifier(e.target.value)}
                    placeholder="0x..."
                    required
                  />
                </label>
                <label className="field-label">
                  Funding goal ({symbol})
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
                <label className="field-label">
                  ProofPass royalty (%)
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
                  Funding window (days)
                  <input
                    className="field"
                    type="number"
                    min="1"
                    value={fundingDays}
                    onChange={(e) => setFundingDays(e.target.value)}
                  />
                </label>
                <label className="field-label">
                  Challenge window (seconds)
                  <input
                    className="field"
                    type="number"
                    min="0"
                    value={challengeSeconds}
                    onChange={(e) => setChallengeSeconds(e.target.value)}
                  />
                </label>
                <label className="field-label">
                  Velocity cooldown (seconds)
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
              <div className="row-between">
                <div>
                  <h2>Milestone Tranches &amp; Splits</h2>
                  <p className="sub">Milestone allocations must total 10,000 bps (100%).</p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className={`status-pill ${allocationValid ? "good" : "warn"} num`}>
                    {totalAllocationBps / 100}% allocated
                  </span>
                  <button type="button" className="btn secondary small" onClick={addMilestone}>
                    <Plus size={13} /> Add milestone
                  </button>
                </div>
              </div>

              <div className="section-rule ruled-list">
                {milestones.map((m, mIdx) => (
                  <div key={mIdx} className="ruled-row stack">
                    <div className="row-between">
                      <strong>
                        Milestone {mIdx + 1} ({m.allocationBps / 100}%)
                      </strong>
                      {milestones.length > 1 && (
                        <button type="button" className="btn ghost small" onClick={() => removeMilestone(mIdx)}>
                          <Trash2 size={13} /> Remove milestone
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
                        Deadline (days from launch)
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
                      Specification description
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

                    <div className="row-between">
                      <span className="fine">
                        Contributor splits (sum:{" "}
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
                        <Plus size={12} /> Add split
                      </button>
                    </div>

                    {m.splits.map((s, sIdx) => (
                      <div key={sIdx} className="well stack" style={{ gap: 10 }}>
                        <div className="row-between">
                          <span className="fine">Payee #{sIdx + 1}</span>
                          {m.splits.length > 1 && (
                            <button type="button" className="btn ghost small" onClick={() => removeSplit(mIdx, sIdx)}>
                              Remove
                            </button>
                          )}
                        </div>
                        <div className="grid-2">
                          <label className="field-label">
                            Wallet address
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
                            ERC-8004 handle (without @)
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
                            Share (bps)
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
                            Stream duration (sec, 0 = instant)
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

            <div className="row-between" style={{ gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button type="button" className="btn secondary" disabled={copBusy} onClick={() => void runPreFlightCop()}>
                  {copBusy && <Loader2 size={14} className="spin" />}
                  Pre-flight CoP check
                </button>
                <button type="button" className="btn secondary" onClick={generateSecurityBundles}>
                  Generate PQ + Merkle
                </button>
              </div>
              <button
                type="submit"
                className="btn big"
                disabled={!isConnected || !configured || !allocationValid || busy}
              >
                {busy && <Loader2 size={15} className="spin" />}
                {busy ? "Deploying Campaign" : isConnected ? "Launch Campaign" : "Connect wallet to launch"}
              </button>
            </div>
          </form>

          <aside className="stack" style={{ position: "sticky", top: 84 }}>
            <div className="card stack">
              <div className="row-between">
                <h2>Campaign Blueprint</h2>
                <span className={`status-pill ${allocationValid ? "good" : "warn"}`}>
                  {allocationValid ? "Valid splits" : "Check bps"}
                </span>
              </div>

              <div className="section-rule stack" style={{ gap: 12 }}>
                <div style={{ fontWeight: 600, fontSize: 16 }}>{title || "Untitled Campaign"}</div>
                <dl className="hero-stats" style={{ paddingTop: 12, marginTop: 0, gridTemplateColumns: "1fr 1fr" }}>
                  <div>
                    <dt>Target goal</dt>
                    <dd>
                      {goalAmount || "0"} {symbol}
                    </dd>
                  </div>
                  <div>
                    <dt>ProofPass royalty</dt>
                    <dd style={{ color: "var(--accent)" }}>{royaltyPct || "0"}%</dd>
                  </div>
                </dl>
                <p className="fine">
                  {milestones.length} milestone tranche{milestones.length === 1 ? "" : "s"}, {challengeSeconds}s
                  challenge window, {cooldownSeconds}s cooldown.
                </p>
              </div>

              <div className="section-rule stack" style={{ gap: 8 }}>
                <div className="row-between">
                  <strong>CoP Pre-Flight</strong>
                  <span className="tag">{copChecks ? "Checked" : "Pending"}</span>
                </div>
                {copChecks ? (
                  <div className="stack" style={{ gap: 6 }}>
                    {copChecks.map((item, i) => (
                      <div key={i} className="row-between" style={{ fontSize: 13 }}>
                        <span className="mono">{item.label}</span>
                        <span className={`status-pill ${item.matched ? "good" : "bad"}`}>{item.detail}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="fine">
                    Run Pre-flight CoP check to confirm all contributor wallets match ERC8004Registry before signing.
                  </p>
                )}
              </div>

              <div className="section-rule stack" style={{ gap: 8 }}>
                <div className="row-between">
                  <strong>Post-Quantum Bundle</strong>
                  <span className="tag">{pqBundle ? "Ready" : "Auto on launch"}</span>
                </div>
                {pqBundle ? (
                  <div className="stack" style={{ gap: 8 }}>
                    <div className="fine mono">Root: {pqBundle.rootCommitment.slice(0, 22)}…</div>
                    {pqBundle.milestonePreimages.map((pre, idx) => (
                      <div key={idx} className="well row-between" style={{ padding: "8px 12px" }}>
                        <span className="mono" style={{ fontSize: 12 }}>
                          M{idx + 1}: {pre.slice(0, 18)}…
                        </span>
                        <button type="button" className="btn ghost small" onClick={() => void copyPreimage(idx, pre)}>
                          {copiedPreimage === idx ? <Check size={12} /> : <Copy size={12} />}
                          {copiedPreimage === idx ? "Copied" : "Copy"}
                        </button>
                      </div>
                    ))}
                    {merkleRoots.length > 0 && (
                      <div className="fine mono">
                        Merkle roots: {merkleRoots.map((r, i) => `M${i + 1}:${r.slice(0, 10)}…`).join(", ")}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="fine">
                    Generate PQ + Merkle upfront to copy and archive milestone release preimages before launch.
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
