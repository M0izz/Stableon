"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Fingerprint,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  User,
  UserCheck,
} from "lucide-react";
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
  { value: "0", label: "Human Builder", icon: User },
  { value: "1", label: "Autonomous AI Agent", icon: Bot },
  { value: "2", label: "ERC-8004 Verifier", icon: ShieldCheck },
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
        text: `ERC-8004 Passport minted for @${handle.trim().toLowerCase()} → ${targetWallet}`,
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
            : "Offline ASCII syntax clean (configure registry to verify on-chain wallet ownership).",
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
            <p className="eyebrow">
              <Fingerprint size={14} /> ERC-8004 Trustless Agents · Confirmation of Payee
            </p>
            <h1>Agent Passports &amp; Payee Guard</h1>
            <p className="lede">
              Mint a canonical ERC-8004 Identity NFT for humans, autonomous agents, or verifiers, and inspect any
              claimed handle in real time against Unicode homoglyph &amp; typosquatting attacks.
            </p>
          </div>
          {myPassport && (
            <div className="pill">
              <span className="dot" />
              Passport #{myPassport.tokenId.toString()}: <strong>@{myPassport.handle}</strong> (
              {myPassport.reputationBps / 100}% rep)
            </div>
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
          <form onSubmit={handleRegister} className="card stack">
            <div>
              <h2>Mint ERC-8004 Passport</h2>
              <p className="sub">Bind an ASCII handle permanently to a payout wallet and role.</p>
            </div>

            <div style={{ display: "grid", gap: 6 }}>
              <span className="field-label">Entity Role</span>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8 }}>
                {ENTITY_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = entityType === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setEntityType(opt.value)}
                      className="subcard"
                      style={{
                        textAlign: "left",
                        cursor: "pointer",
                        padding: "11px 12px",
                        borderColor: active ? "var(--cyan)" : undefined,
                        background: active ? "rgba(96, 242, 255, 0.08)" : undefined,
                      }}
                    >
                      <Icon size={15} color={active ? "var(--cyan)" : "var(--text-muted)"} />
                      <div style={{ marginTop: 6, fontSize: 12.5, fontWeight: 600, color: "var(--text)" }}>
                        {opt.label}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="field-label">
              Handle (ASCII lowercase a-z, 0-9, _, -)
              <input className="field" value={handle} onChange={(e) => setHandle(e.target.value)} required />
            </label>

            {liveMintSpoof.homoglyphFlags.length > 0 && (
              <div className="notice bad">
                <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <AlertTriangle size={14} /> Non-ASCII or Unsafe Handle Detected
                </strong>
                <span className="fine" style={{ color: "#fecaca" }}>
                  {liveMintSpoof.homoglyphFlags.join(" | ")}
                </span>
              </div>
            )}

            <label className="field-label">
              Bound Payout Wallet (defaults to connected wallet)
              <input
                className="field"
                placeholder={userAddress ?? "0x..."}
                value={payoutWallet}
                onChange={(e) => setPayoutWallet(e.target.value)}
              />
            </label>

            <label className="field-label">
              Agent Card URI (A2A / MCP JSON)
              <input className="field" value={agentCardURI} onChange={(e) => setAgentCardURI(e.target.value)} />
            </label>

            <motion.button
              type="submit"
              className="btn"
              whileTap={{ scale: 0.97 }}
              disabled={!isConnected || !registry || busy || liveMintSpoof.homoglyphFlags.length > 0}
            >
              {busy ? <Loader2 size={15} className="spin" /> : <Fingerprint size={15} />}
              {busy ? "Minting Passport..." : "Mint ERC-8004 Identity NFT"}
            </motion.button>
          </form>

          <form onSubmit={runCopVerification} className="card stack">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div>
                <h2>
                  <UserCheck size={17} color="var(--cyan)" /> Confirmation of Payee Risk Gauge
                </h2>
                <p className="sub">Live homoglyph scanner + on-chain ERC8004Registry verification.</p>
              </div>
              <span className={`status-pill ${liveSpoofDetected ? "bad" : "good"}`}>
                {liveSpoofDetected ? "SPOOF ALERT" : "ASCII CLEAN"}
              </span>
            </div>

            {/* Live Risk Meter */}
            <div
              className="subcard stack"
              style={{
                gap: 8,
                borderColor: liveSpoofDetected ? "var(--bad-line)" : "var(--good-line)",
                background: liveSpoofDetected ? "var(--bad-bg)" : "var(--good-bg)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13 }}>
                <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {liveSpoofDetected ? (
                    <ShieldAlert size={15} color="var(--bad)" />
                  ) : (
                    <ShieldCheck size={15} color="var(--good)" />
                  )}
                  {liveSpoofDetected ? "Payee Spoofing Pattern Flagged" : "No Unicode / Typosquat Collision"}
                </strong>
                <span className="mono" style={{ fontSize: 11.5 }}>
                  {liveSpoofDetected ? "RISK: HIGH" : "RISK: LOW"}
                </span>
              </div>
              <div className="progress">
                <span
                  style={{
                    width: liveSpoofDetected ? "94%" : "18%",
                    background: liveSpoofDetected
                      ? "linear-gradient(90deg, #f59e0b, #ef4444)"
                      : "linear-gradient(90deg, #10b981, #60f2ff)",
                  }}
                />
              </div>
              <div className="fine" style={{ color: "var(--text-2)" }}>
                {liveSpoofDetected
                  ? liveInspectorSpoof.homoglyphFlags.join(" | ") ||
                    `Close match to protected handle @${liveInspectorSpoof.similarHandle}`
                  : `Handle "${checkHandle}" is pure safe ASCII and distinct from watchlist entries.`}
              </div>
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
              Claimed Handle to Inspect
              <input className="field" value={checkHandle} onChange={(e) => setCheckHandle(e.target.value)} />
            </label>

            <label className="field-label">
              Target Wallet Address (on-chain ownership lookup)
              <input
                className="field"
                placeholder={userAddress ?? "0x..."}
                value={checkWallet}
                onChange={(e) => setCheckWallet(e.target.value)}
              />
            </label>

            <label className="field-label">
              Known Handles Watchlist (Typosquatting Guard)
              <input className="field" value={knownHandles} onChange={(e) => setKnownHandles(e.target.value)} />
            </label>

            <motion.button
              type="submit"
              className="btn secondary"
              whileTap={{ scale: 0.97 }}
              disabled={copBusy}
            >
              {copBusy ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
              Verify Payee On-Chain + Heuristic Scan
            </motion.button>

            {copResult && (
              <div className={`notice ${copResult.risk === "SAFE" ? "good" : copResult.risk === "CRITICAL_SPOOF" ? "bad" : "warn"}`}>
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
