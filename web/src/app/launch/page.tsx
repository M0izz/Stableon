"use client";

import { useState } from "react";
import { keccak256, parseUnits, stringToHex, toHex, type Address, type Hex } from "viem";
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

export default function LaunchCampaignPage() {
  const { net } = useNetwork();
  const { registry, vault } = useProofCrowdAddresses();
  const { address: userAddress, isConnected } = useAccount();
  const publicClient = usePublicClient({ chainId: net.chain.id });
  const { writeContractAsync } = useWriteContract();
  const { decimals, symbol } = useToken();

  const [title, setTitle] = useState("Autonomous SDK & AI Oracle");
  const [verifier, setVerifier] = useState("");
  const [goalAmount, setGoalAmount] = useState("100");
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
  const [copStatus, setCopStatus] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "good" | "bad"; text: string; hash?: string } | null>(null);
  const [busy, setBusy] = useState(false);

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
      setCopStatus("Configure ERC8004Registry address first.");
      return;
    }
    const messages: string[] = [];
    for (let i = 0; i < milestones.length; i++) {
      for (const s of milestones[i].splits) {
        const [matched, , rep, , , reason] = await publicClient.readContract({
          address: registry,
          abi: erc8004RegistryAbi,
          functionName: "verifyPayee",
          args: [(s.wallet || "0x0000000000000000000000000000000000000000") as Address, s.handle],
        });
        messages.push(`M${i + 1} @${s.handle}: ${matched ? `VERIFIED (rep ${Number(rep) / 100}%)` : `FAILED — ${reason}`}`);
      }
    }
    setCopStatus(messages.join(" | "));
  }

  async function handleLaunch(e: React.FormEvent) {
    e.preventDefault();
    if (!vault || !publicClient) return;
    setBusy(true);
    setNotice(null);
    try {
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
        text: "Campaign launched on-chain! Save your Post-Quantum milestone preimages below for verifier releases.",
        hash: txHash,
      });
    } catch (err) {
      setNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Zero-Custody Escrow Setup</p>
          <h1>Launch a ProofCrowd Campaign</h1>
          <p className="lede">
            Lock contributor splits upfront (verified via ERC-8004 Confirmation of Payee), generate a Post-Quantum
            Keccak hash-chain gate, and commit a confidential Merkle payroll root.
          </p>
        </div>
      </div>

      <ContractConfigBanner />

      {notice && (
        <div className={`notice ${notice.kind}`}>
          <div className="row-between">
            <strong>{notice.text}</strong>
            {notice.hash && net.hasExplorer && (
              <a href={txUrl(notice.hash)} target="_blank" rel="noreferrer" className="mono">
                Explorer ↗
              </a>
            )}
          </div>
        </div>
      )}

      <form onSubmit={handleLaunch} className="stack">
        <div className="card stack">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <h2>1. Campaign & Security Parameters</h2>
            {userAddress && (
              <button
                type="button"
                className="btn small secondary"
                onClick={() => {
                  setVerifier(userAddress);
                  setMilestones((prev) =>
                    prev.map((m) => ({
                      ...m,
                      splits: m.splits.map((s) => ({
                        ...s,
                        wallet: s.wallet || userAddress,
                        handle: s.handle || "alice_dev",
                      })),
                    })),
                  );
                }}
              >
                Auto-Fill My Wallet for Solo Test
              </button>
            )}
          </div>
          <div className="grid-2">
            <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
              <span>Campaign Title</span>
              <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} required />
            </label>
            <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
              <span>ERC-8004 Verifier Address (must hold Verifier/AiAgent passport)</span>
              <input
                className="field"
                placeholder="0x..."
                value={verifier}
                onChange={(e) => setVerifier(e.target.value)}
                required
              />
            </label>
            <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
              <span>Goal Amount ({symbol})</span>
              <input className="field" type="number" value={goalAmount} onChange={(e) => setGoalAmount(e.target.value)} />
            </label>
            <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
              <span>Backer Revenue Share Royalty (%)</span>
              <input className="field" type="number" max="50" value={royaltyPct} onChange={(e) => setRoyaltyPct(e.target.value)} />
            </label>
            <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
              <span>Funding Window (days)</span>
              <input className="field" type="number" value={fundingDays} onChange={(e) => setFundingDays(e.target.value)} />
            </label>
            <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
              <span>Challenge Window / Velocity Cooldown (sec)</span>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  className="field"
                  type="number"
                  value={challengeSeconds}
                  onChange={(e) => setChallengeSeconds(e.target.value)}
                />
                <input
                  className="field"
                  type="number"
                  value={cooldownSeconds}
                  onChange={(e) => setCooldownSeconds(e.target.value)}
                />
              </div>
            </label>
          </div>
        </div>

        <div className="card stack">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div>
              <h2>2. Milestones & Confirmation-of-Payee Payroll Splits</h2>
              <p className="sub">Each contributor must own a matching ERC-8004 handle & wallet.</p>
            </div>
            <button type="button" className="btn small secondary" onClick={runPreFlightCop}>
              Run Pre-Flight CoP Check
            </button>
          </div>

          {copStatus && <div className="notice warn">{copStatus}</div>}

          {milestones.map((m, mIdx) => (
            <div
              key={mIdx}
              style={{ padding: 16, borderRadius: 12, border: "1px solid var(--line-strong)", display: "grid", gap: 12 }}
            >
              <div className="grid-2">
                <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                  <span>Milestone {mIdx + 1} Allocation (bps, total 10000)</span>
                  <input
                    className="field"
                    type="number"
                    value={m.allocationBps}
                    onChange={(e) => {
                      const next = [...milestones];
                      next[mIdx].allocationBps = Number(e.target.value);
                      setMilestones(next);
                    }}
                  />
                </label>
                <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                  <span>Acceptance Specification</span>
                  <input
                    className="field"
                    value={m.specText}
                    onChange={(e) => {
                      const next = [...milestones];
                      next[mIdx].specText = e.target.value;
                      setMilestones(next);
                    }}
                  />
                </label>
              </div>

              {m.splits.map((s, sIdx) => (
                <div key={sIdx} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr 1fr", gap: 8 }}>
                  <input
                    className="field"
                    placeholder="Contributor 0xWallet"
                    value={s.wallet}
                    onChange={(e) => {
                      const next = [...milestones];
                      next[mIdx].splits[sIdx].wallet = e.target.value;
                      setMilestones(next);
                    }}
                    required
                  />
                  <input
                    className="field"
                    placeholder="ERC-8004 handle"
                    value={s.handle}
                    onChange={(e) => {
                      const next = [...milestones];
                      next[mIdx].splits[sIdx].handle = e.target.value;
                      setMilestones(next);
                    }}
                    required
                  />
                  <input
                    className="field"
                    placeholder="Private Role"
                    value={s.role}
                    onChange={(e) => {
                      const next = [...milestones];
                      next[mIdx].splits[sIdx].role = e.target.value;
                      setMilestones(next);
                    }}
                  />
                  <input
                    className="field"
                    type="number"
                    placeholder="Share bps"
                    value={s.shareBps}
                    onChange={(e) => {
                      const next = [...milestones];
                      next[mIdx].splits[sIdx].shareBps = Number(e.target.value);
                      setMilestones(next);
                    }}
                  />
                  <input
                    className="field"
                    type="number"
                    placeholder="Vesting (s)"
                    value={s.vestingDuration}
                    onChange={(e) => {
                      const next = [...milestones];
                      next[mIdx].splits[sIdx].vestingDuration = Number(e.target.value);
                      setMilestones(next);
                    }}
                  />
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="card stack">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div>
              <h2>3. Post-Quantum Hash Chain & Confidential Merkle Roots</h2>
              <p className="sub">
                Generates quantum-resistant Keccak preimages (one-time milestone release passes) + private payroll commitments.
              </p>
            </div>
            <button type="button" className="btn small secondary" onClick={generateSecurityBundles}>
              Generate PQ Hash Chain & Merkle Roots
            </button>
          </div>

          {pqBundle && (
            <pre className="code">
              {`PQ On-Chain Commitment (H^${pqBundle.steps}): ${pqBundle.rootCommitment}\n` +
                pqBundle.milestonePreimages
                  .map((p, i) => `Milestone ${i + 1} Preimage: ${p}`)
                  .join("\n") +
                (merkleRoots.length ? `\nPayroll Merkle Roots: ${merkleRoots.join(", ")}` : "")}
            </pre>
          )}

          <button type="submit" className="btn big" disabled={!isConnected || !vault || busy}>
            {busy ? "Deploying Campaign on Aevum…" : "Create ProofCrowd Campaign"}
          </button>
        </div>
      </form>
    </main>
  );
}
