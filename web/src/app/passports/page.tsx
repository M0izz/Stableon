"use client";

import { useState } from "react";
import type { Address } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { erc8004RegistryAbi, txUrl } from "@aevum-kit/aevum";
import { ContractConfigBanner } from "@/components/ContractConfigBanner";
import { explain } from "@/lib/errors";
import { useNetwork } from "@/lib/network";
import { detectHandleSpoofing } from "@/lib/security";
import { useProofCrowdAddresses } from "@/lib/useAddresses";

export default function PassportsPage() {
  const { net } = useNetwork();
  const { registry } = useProofCrowdAddresses();
  const { address: userAddress, isConnected } = useAccount();
  const publicClient = usePublicClient({ chainId: net.chain.id });
  const { writeContractAsync } = useWriteContract();

  const [handle, setHandle] = useState("alice_dev");
  const [entityType, setEntityType] = useState("0");
  const [payoutWallet, setPayoutWallet] = useState("");
  const [agentCardURI, setAgentCardURI] = useState("https://stableon.app/.well-known/agent.json");

  const [checkWallet, setCheckWallet] = useState("");
  const [checkHandle, setCheckHandle] = useState("alice_dev");
  const [knownHandles, setKnownHandles] = useState("alice_dev, auditbot_9, sentinel_verifier");
  const [copResult, setCopResult] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "good" | "bad"; text: string; hash?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    if (!registry || !publicClient) return;
    setBusy(true);
    setNotice(null);
    try {
      const targetWallet = (payoutWallet.trim() || userAddress) as Address;
      const hash = await writeContractAsync({
        address: registry,
        abi: erc8004RegistryAbi,
        functionName: "registerPassport",
        args: [handle.trim(), Number(entityType), targetWallet, agentCardURI.trim()],
        type: "legacy",
      });
      await publicClient.waitForTransactionReceipt({ hash });
      setNotice({
        kind: "good",
        text: `ERC-8004 Passport minted for @${handle.toLowerCase()} → ${targetWallet}`,
        hash,
      });
    } catch (err) {
      setNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusy(false);
    }
  }

  async function runCopVerification(e: React.FormEvent) {
    e.preventDefault();
    const localSpoof = detectHandleSpoofing(
      checkHandle,
      knownHandles
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
    if (!publicClient || !registry) {
      setCopResult(
        JSON.stringify(
          {
            mode: "offline-spoof-scanner",
            riskLevel: localSpoof.homoglyphFlags.length > 0 ? "CRITICAL_SPOOF" : "SYNTAX_OK",
            ...localSpoof,
          },
          null,
          2,
        ),
      );
      return;
    }

    try {
      const [matched, tokenId, reputationBps, registeredWallet, eType, reason] = await publicClient.readContract({
        address: registry,
        abi: erc8004RegistryAbi,
        functionName: "verifyPayee",
        args: [(checkWallet.trim() || "0x0000000000000000000000000000000000000000") as Address, checkHandle],
      });
      setCopResult(
        JSON.stringify(
          {
            matched,
            tokenId: tokenId.toString(),
            reputationBps: Number(reputationBps),
            registeredWallet,
            entityType: ["Human", "AiAgent", "Verifier"][eType] ?? eType,
            reason,
            localSpoofFlags: localSpoof.homoglyphFlags,
          },
          null,
          2,
        ),
      );
    } catch (err) {
      setCopResult(explain(err));
    }
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">ERC-8004 Trustless Agents · Track 4</p>
          <h1>Agent Passports & Confirmation of Payee</h1>
          <p className="lede">
            Register an on-chain ERC-8004 Identity NFT for humans, AI agents, or verifiers. Enforces strict ASCII
            normalization to eliminate homoglyph spoofing and address poisoning.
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

      <div className="grid-2">
        <form onSubmit={handleRegister} className="card stack">
          <h2>Mint ERC-8004 Passport</h2>
          <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
            <span>Handle (ASCII a-z, 0-9, _, -)</span>
            <input className="field" value={handle} onChange={(e) => setHandle(e.target.value)} required />
          </label>
          <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
            <span>Entity Role</span>
            <select className="field" value={entityType} onChange={(e) => setEntityType(e.target.value)}>
              <option value="0">Human Builder</option>
              <option value="1">Autonomous AI Agent (MCP/A2A)</option>
              <option value="2">ERC-8004 Deliverable Verifier</option>
            </select>
          </label>
          <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
            <span>Bound Payout Wallet (defaults to connected wallet)</span>
            <input
              className="field"
              placeholder={userAddress ?? "0x..."}
              value={payoutWallet}
              onChange={(e) => setPayoutWallet(e.target.value)}
            />
          </label>
          <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
            <span>Agent Card URI (A2A / MCP JSON)</span>
            <input className="field" value={agentCardURI} onChange={(e) => setAgentCardURI(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={!isConnected || !registry || busy}>
            {busy ? "Minting Passport…" : "Mint ERC-8004 Identity NFT"}
          </button>
        </form>

        <form onSubmit={runCopVerification} className="card stack">
          <h2>Confirmation of Payee (CoP) Inspector</h2>
          <p className="sub">
            Verify that a claimed handle genuinely belongs to a wallet before sending or splitting funds.
          </p>
          <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
            <span>Claimed Handle (try Cyrillic &quot;аlice_dev&quot; or typo &quot;alice_d3v&quot;)</span>
            <input className="field" value={checkHandle} onChange={(e) => setCheckHandle(e.target.value)} />
          </label>
          <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
            <span>Target Wallet Address</span>
            <input
              className="field"
              placeholder="0x..."
              value={checkWallet}
              onChange={(e) => setCheckWallet(e.target.value)}
            />
          </label>
          <label style={{ display: "grid", gap: 6, fontSize: 14 }}>
            <span>Known Handles Watchlist (Typosquatting Guard)</span>
            <input className="field" value={knownHandles} onChange={(e) => setKnownHandles(e.target.value)} />
          </label>
          <button type="submit" className="btn secondary">
            Verify Payee Identity
          </button>
          {copResult && <pre className="code">{copResult}</pre>}
        </form>
      </div>
    </main>
  );
}
