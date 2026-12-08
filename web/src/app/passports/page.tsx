"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Loader2 } from "lucide-react";
import type { Address } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { erc8004RegistryAbi, txUrl } from "@aevum-kit/aevum";
import { ContractConfigBanner } from "@/components/ContractConfigBanner";
import { explain } from "@/lib/errors";
import { useNetwork } from "@/lib/network";
import { detectHandleSpoofing } from "@/lib/security";
import { useProofCrowdAddresses } from "@/lib/useAddresses";

const SPOOF_PRESETS = [
  { label: 'Cyrillic "аlice_dev"', value: "аlice_dev" },
  { label: 'Typosquat "alice_d3v"', value: "alice_d3v" },
  { label: "Zero-Width Trick", value: "alice\u200B_dev" },
  { label: 'Valid "alice_dev"', value: "alice_dev" },
];

const ENTITY_OPTIONS = [
  { value: "0", label: "Human Builder" },
  { value: "1", label: "AI Agent" },
  { value: "2", label: "Verifier" },
];

interface PassportRecord {
  tokenId: bigint;
  handle: string;
  payoutWallet: Address;
  reputationBps: number;
  active: boolean;
  entityType: number;
}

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
  const [checkHandle, setCheckHandle] = useState("аlice_dev");
  const [knownHandles, setKnownHandles] = useState("alice_dev, auditbot_9, sentinel_verifier");
  const [copResult, setCopResult] = useState<{
    risk: "SAFE" | "CRITICAL_SPOOF" | "UNMATCHED";
    detail: string;
    json: unknown;
  } | null>(null);
  const [copBusy, setCopBusy] = useState(false);

  const [myPassport, setMyPassport] = useState<PassportRecord | null>(null);
  const [notice, setNotice] = useState<{ kind: "good" | "bad"; text: string; hash?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const watchlist = useMemo(
    () =>
      knownHandles
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    [knownHandles],
  );

  const liveMintSpoof = useMemo(() => detectHandleSpoofing(handle, []), [handle]);
  const liveInspectorSpoof = useMemo(() => detectHandleSpoofing(checkHandle, watchlist), [checkHandle, watchlist]);

  const loadMyPassport = useCallback(async () => {
    if (!publicClient || !registry || !userAddress) {
      setMyPassport(null);
      return;
    }
    try {
      const [tokenId, p] = await publicClient.readContract({
        address: registry,
        abi: erc8004RegistryAbi,
        functionName: "getPassportByWallet",
        args: [userAddress],
      });
      if (tokenId > 0n) {
        setMyPassport({
          tokenId,
          handle: p.handle,
          payoutWallet: p.payoutWallet,
          reputationBps: Number(p.reputationBps),
          active: p.active,
          entityType: Number(p.entityType),
        });
      } else {
        setMyPassport(null);
      }
    } catch {
      setMyPassport(null);
    }
  }, [publicClient, registry, userAddress]);

  useEffect(() => {
    void loadMyPassport();
  }, [loadMyPassport]);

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
        text: `ERC-8004 Passport minted for @${handle.trim().toLowerCase()} bound to ${targetWallet}.`,
        hash,
      });
      await loadMyPassport();
    } catch (err) {
      setNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusy(false);
    }
  }

  async function runCopVerification(e: React.FormEvent) {
    e.preventDefault();
    setCopBusy(true);
    try {
      const hasLocalFlag =
        liveInspectorSpoof.homoglyphFlags.length > 0 ||
        Boolean(liveInspectorSpoof.similarHandle && liveInspectorSpoof.similarHandle !== checkHandle);

      if (!publicClient || !registry) {
        setCopResult({
          risk: hasLocalFlag ? "CRITICAL_SPOOF" : "SAFE",
          detail: hasLocalFlag
            ? liveInspectorSpoof.homoglyphFlags.join(" | ") || `Similar to @${liveInspectorSpoof.similarHandle}`
            : "ASCII check passed (configure Registry to verify wallet ownership on-chain).",
          json: {
            mode: "offline-spoof-scanner",
            riskLevel: hasLocalFlag ? "CRITICAL_SPOOF" : "SYNTAX_OK",
            ...liveInspectorSpoof,
          },
        });
        return;
      }

      const [matched, tokenId, reputationBps, registeredWallet, eType, reason] = await publicClient.readContract({
        address: registry,
        abi: erc8004RegistryAbi,
        functionName: "verifyPayee",
        args: [(checkWallet.trim() || "0x0000000000000000000000000000000000000000") as Address, checkHandle],
      });

      const risk: "SAFE" | "CRITICAL_SPOOF" | "UNMATCHED" = hasLocalFlag
        ? "CRITICAL_SPOOF"
        : matched
          ? "SAFE"
          : "UNMATCHED";

      setCopResult({
        risk,
        detail: hasLocalFlag
          ? `Spoof pattern detected: ${liveInspectorSpoof.homoglyphFlags.join(" | ") || `looks like @${liveInspectorSpoof.similarHandle}`}`
          : matched
            ? `On-chain Confirmation of Payee passed (Passport #${tokenId.toString()}, Rep ${Number(reputationBps) / 100}%).`
            : reason || "Wallet is not bound to this handle on ERC8004Registry.",
        json: {
          matched,
          tokenId: tokenId.toString(),
          reputationBps: Number(reputationBps),
          registeredWallet,
          entityType: ["Human", "AiAgent", "Verifier"][eType] ?? eType,
          reason,
          localSpoofFlags: liveInspectorSpoof.homoglyphFlags,
          similarHandle: liveInspectorSpoof.similarHandle,
        },
      });
    } catch (err) {
      setCopResult({
        risk: "UNMATCHED",
        detail: explain(err),
        json: { error: explain(err) },
      });
    } finally {
      setCopBusy(false);
    }
  }

  const liveSpoofDetected =
    liveInspectorSpoof.homoglyphFlags.length > 0 ||
    Boolean(liveInspectorSpoof.similarHandle && liveInspectorSpoof.similarHandle !== checkHandle);

  return (
    <>
      <ContractConfigBanner />
      <main className="shell">
        <div className="page-head">
          <div>
            <h1>ERC-8004 Passports &amp; Confirmation of Payee</h1>
            <p className="lede">
              Mint a canonical ASCII handle bound to a payout wallet for human builders, AI agents, or verifiers, and
              verify payees against Unicode homoglyph or typosquatting attacks.
            </p>
          </div>
          {myPassport && (
            <span className="status-pill good num">
              Passport #{myPassport.tokenId.toString()}: @{myPassport.handle} ({myPassport.reputationBps / 100}% rep)
            </span>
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
          <form onSubmit={handleRegister} className="card stack">
            <div>
              <h2>Mint ERC-8004 Passport</h2>
              <p className="sub">Bind an ASCII handle on-chain to a payout address and role.</p>
            </div>

            <div className="field-label">
              <span>Entity role</span>
              <div className="seg" role="radiogroup" aria-label="Entity role">
                {ENTITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={entityType === opt.value}
                    onClick={() => setEntityType(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="field-label">
              Handle (ASCII a-z, 0-9, _, -)
              <input className="field" value={handle} onChange={(e) => setHandle(e.target.value)} required />
            </label>

            {liveMintSpoof.homoglyphFlags.length > 0 && (
              <div className="notice bad">
                <strong>Unsafe or non-ASCII handle rejected</strong>
                <span className="fine" style={{ color: "#fecaca" }}>
                  {liveMintSpoof.homoglyphFlags.join(" | ")}
                </span>
              </div>
            )}

            <label className="field-label">
              Bound payout wallet (defaults to connected address)
              <input
                className="field"
                placeholder={userAddress ?? "0x..."}
                value={payoutWallet}
                onChange={(e) => setPayoutWallet(e.target.value)}
              />
            </label>

            <label className="field-label">
              Agent Card URI
              <input className="field" value={agentCardURI} onChange={(e) => setAgentCardURI(e.target.value)} />
            </label>

            <div>
              <button
                type="submit"
                className="btn"
                disabled={!isConnected || !registry || busy || liveMintSpoof.homoglyphFlags.length > 0}
              >
                {busy && <Loader2 size={14} className="spin" />}
                {busy ? "Minting Passport" : isConnected ? "Mint ERC-8004 Identity" : "Connect wallet to mint"}
              </button>
            </div>
          </form>

          <form onSubmit={runCopVerification} className="card stack">
            <div className="row-between">
              <div>
                <h2>Payee Risk Inspector</h2>
                <p className="sub">Live homoglyph screening paired with ERC8004Registry verification.</p>
              </div>
              <span className={`status-pill ${liveSpoofDetected ? "bad" : "good"}`}>
                {liveSpoofDetected ? "Spoof flagged" : "ASCII clean"}
              </span>
            </div>

            <div className={`notice ${liveSpoofDetected ? "bad" : "good"}`}>
              <strong>
                {liveSpoofDetected ? "Payee spoofing pattern detected" : "No homoglyph or typosquat collision"}
              </strong>
              <span className="fine" style={{ color: "var(--text-2)" }}>
                {liveSpoofDetected
                  ? liveInspectorSpoof.homoglyphFlags.join(" | ") ||
                    `Close match to registered handle @${liveInspectorSpoof.similarHandle}`
                  : `Handle "${checkHandle}" uses clean ASCII and is distinct from watchlist handles.`}
              </span>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {SPOOF_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="btn ghost small"
                  onClick={() => setCheckHandle(p.value)}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <label className="field-label">
              Claimed handle
              <input className="field" value={checkHandle} onChange={(e) => setCheckHandle(e.target.value)} />
            </label>

            <label className="field-label">
              Target wallet address
              <input
                className="field"
                placeholder={userAddress ?? "0x..."}
                value={checkWallet}
                onChange={(e) => setCheckWallet(e.target.value)}
              />
            </label>

            <label className="field-label">
              Watchlist handles
              <input className="field" value={knownHandles} onChange={(e) => setKnownHandles(e.target.value)} />
            </label>

            <div>
              <button type="submit" className="btn secondary" disabled={copBusy}>
                {copBusy && <Loader2 size={14} className="spin" />}
                Verify payee on-chain
              </button>
            </div>

            {copResult && (
              <div
                className={`notice ${copResult.risk === "SAFE" ? "good" : copResult.risk === "CRITICAL_SPOOF" ? "bad" : "warn"}`}
              >
                <div className="row-between">
                  <strong>{copResult.detail}</strong>
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={async () => {
                      await navigator.clipboard.writeText(JSON.stringify(copResult.json, null, 2));
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
                <pre className="code">{JSON.stringify(copResult.json, null, 2)}</pre>
              </div>
            )}
          </form>
        </div>
      </main>
    </>
  );
}
