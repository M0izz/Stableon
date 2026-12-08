"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  ArrowRightLeft,
  CheckCircle2,
  Coins,
  ExternalLink,
  Flame,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Ticket,
  Wallet,
} from "lucide-react";
import { erc20Abi, proofCrowdVaultAbi, proofPassNftAbi, txUrl } from "@aevum-kit/aevum";
import { formatUnits, keccak256, parseUnits, stringToHex, type Address, type Hex } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { ContractConfigBanner } from "@/components/ContractConfigBanner";
import { useToken } from "@/components/useToken";
import { explain } from "@/lib/errors";
import { useNetwork } from "@/lib/network";
import { useProofCrowdAddresses } from "@/lib/useAddresses";

interface PassItem {
  passId: bigint;
  campaignId: bigint;
  amount: bigint;
  pendingRoyalties: bigint;
  rageQuitEligible: boolean;
  refunded: boolean;
}

interface StreamItem {
  streamId: bigint;
  campaignId: bigint;
  milestoneIndex: bigint;
  totalAmount: bigint;
  claimedAmount: bigint;
  vestedClaimable: bigint;
  startTime: bigint;
  duration: bigint;
}

export default function PortfolioPage() {
  const { net } = useNetwork();
  const { passNft, vault, configured } = useProofCrowdAddresses();
  const { address: userAddress, isConnected } = useAccount();
  const publicClient = usePublicClient({ chainId: net.chain.id });
  const { writeContractAsync } = useWriteContract();
  const { address: tokenAddress, decimals, symbol } = useToken();

  const [passes, setPasses] = useState<PassItem[]>([]);
  const [streams, setStreams] = useState<StreamItem[]>([]);
  const [transferredRoyalties, setTransferredRoyalties] = useState<bigint>(0n);
  const [transferTo, setTransferTo] = useState<Record<string, string>>({});
  const [serviceCampaignId, setServiceCampaignId] = useState("1");
  const [serviceAmount, setServiceAmount] = useState("2");
  const [notice, setNotice] = useState<{ kind: "good" | "bad"; text: string; hash?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    if (streams.length === 0) return;
    const timer = setInterval(() => {
      setNowSec(Date.now() / 1000);
    }, 150);
    return () => clearInterval(timer);
  }, [streams.length]);

  const loadPortfolio = useCallback(async () => {
    if (!publicClient || !vault || !passNft || !userAddress) return;
    setLoading(true);
    try {
      const [nextPassId, nextStreamId, transRoy] = await Promise.all([
        publicClient.readContract({ address: vault, abi: proofCrowdVaultAbi, functionName: "nextPassId" }),
        publicClient.readContract({ address: vault, abi: proofCrowdVaultAbi, functionName: "nextStreamId" }),
        publicClient.readContract({
          address: vault,
          abi: proofCrowdVaultAbi,
          functionName: "claimableTransferredRoyalties",
          args: [userAddress],
        }),
      ]);
      setTransferredRoyalties(transRoy);

      const ownedPasses: PassItem[] = [];
      for (let i = 1; i < Number(nextPassId); i++) {
        const pid = BigInt(i);
        try {
          const owner = await publicClient.readContract({
            address: passNft,
            abi: proofPassNftAbi,
            functionName: "ownerOf",
            args: [pid],
          });
          if (owner.toLowerCase() === userAddress.toLowerCase()) {
            const [pos, pending] = await Promise.all([
              publicClient.readContract({
                address: vault,
                abi: proofCrowdVaultAbi,
                functionName: "getPassPosition",
                args: [pid],
              }),
              publicClient.readContract({
                address: vault,
                abi: proofCrowdVaultAbi,
                functionName: "pendingRoyalties",
                args: [pid],
              }),
            ]);
            const rq = await publicClient.readContract({
              address: vault,
              abi: proofCrowdVaultAbi,
              functionName: "isRageQuitEligible",
              args: [pos.campaignId],
            });
            ownedPasses.push({
              passId: pid,
              campaignId: pos.campaignId,
              amount: pos.amount,
              pendingRoyalties: pending,
              rageQuitEligible: rq,
              refunded: pos.refunded,
            });
          }
        } catch {
          // burned pass
        }
      }
      setPasses(ownedPasses);

      const myStreams: StreamItem[] = [];
      for (let i = 1; i < Number(nextStreamId); i++) {
        const sid = BigInt(i);
        const s = await publicClient.readContract({
          address: vault,
          abi: proofCrowdVaultAbi,
          functionName: "getStream",
          args: [sid],
        });
        if (s.recipient.toLowerCase() === userAddress.toLowerCase()) {
          const vested = await publicClient.readContract({
            address: vault,
            abi: proofCrowdVaultAbi,
            functionName: "vestedClaimable",
            args: [sid],
          });
          myStreams.push({
            streamId: sid,
            campaignId: s.campaignId,
            milestoneIndex: s.milestoneIndex,
            totalAmount: s.totalAmount,
            claimedAmount: s.claimedAmount,
            vestedClaimable: vested,
            startTime: s.startTime,
            duration: s.duration,
          });
        }
      }
      setStreams(myStreams);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [publicClient, vault, passNft, userAddress]);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  async function runTx(key: string, msg: string, fn: () => Promise<Hex>) {
    if (!publicClient) return;
    setBusy(key);
    setNotice(null);
    try {
      const hash = await fn();
      await publicClient.waitForTransactionReceipt({ hash });
      setNotice({ kind: "good", text: msg, hash });
      await loadPortfolio();
    } catch (err) {
      setNotice({ kind: "bad", text: explain(err) });
    } finally {
      setBusy(null);
    }
  }

  async function handlePayForService(e: React.FormEvent) {
    e.preventDefault();
    if (!vault || !tokenAddress || !publicClient || !userAddress) return;
    await runTx(
      "service",
      `Paid ${serviceAmount} ${symbol} to Campaign #${serviceCampaignId} (royalties routed to ProofPass holders!)`,
      async () => {
        const amount = parseUnits(serviceAmount, decimals);
        const allowance = await publicClient.readContract({
          address: tokenAddress,
          abi: erc20Abi,
          functionName: "allowance",
          args: [userAddress, vault],
        });
        if (allowance < amount) {
          const approveTx = await writeContractAsync({
            address: tokenAddress,
            abi: erc20Abi,
            functionName: "approve",
            args: [vault, amount],
            type: "legacy",
          });
          await publicClient.waitForTransactionReceipt({ hash: approveTx });
        }
        const orderId = keccak256(stringToHex(`order-${Date.now()}`));
        return writeContractAsync({
          address: vault,
          abi: proofCrowdVaultAbi,
          functionName: "payForService",
          args: [BigInt(serviceCampaignId), orderId, amount],
          type: "legacy",
        });
      },
    );
  }

  const totalPendingRoyalties = useMemo(
    () => passes.reduce((acc, p) => acc + p.pendingRoyalties, 0n) + transferredRoyalties,
    [passes, transferredRoyalties],
  );

  return (
    <>
      <ContractConfigBanner />
      <main className="shell">
        <div className="page-head">
          <div>
            <p className="eyebrow">
              <Activity size={14} /> Digital Ownership · Sablier-Style Vesting
            </p>
            <h1>Portfolio &amp; Streaming Payroll</h1>
            <p className="lede">
              Claim backer royalties from ProofPassNFT positions, watch linear per-second milestone payroll streams
              unlock live, execute Rage-Quit escrow refunds, or simulate customer service revenue.
            </p>
          </div>
          {isConnected && configured && (
            <motion.button
              type="button"
              className="btn secondary"
              whileTap={{ scale: 0.96 }}
              disabled={loading}
              onClick={() => void loadPortfolio()}
            >
              <RefreshCw size={14} className={loading ? "spin" : ""} />
              {loading ? "Syncing..." : "Sync On-Chain"}
            </motion.button>
          )}
        </div>

        <section className="kpi-grid">
          <div className="kpi-box">
            <div className="kpi-label">Owned ProofPass NFTs</div>
            <div className="kpi-value num">{passes.length}</div>
            <div className="kpi-sub">Active revenue-share stakes</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">Claimable Royalties</div>
            <div className="kpi-value num" style={{ color: "var(--good)" }}>
              {Number(formatUnits(totalPendingRoyalties, decimals)).toLocaleString(undefined, {
                maximumFractionDigits: 4,
              })}{" "}
              <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{symbol}</span>
            </div>
            <div className="kpi-sub">Direct + transferred pass payouts</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">Payroll Streams</div>
            <div className="kpi-value num" style={{ color: "var(--cyan)" }}>
              {streams.length}
            </div>
            <div className="kpi-sub">Linear vesting tranches</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">Wallet Status</div>
            <div className="kpi-value" style={{ fontSize: 17, paddingTop: 4 }}>
              <span className={`status-pill ${isConnected ? "good" : "warn"}`}>
                <Wallet size={12} /> {isConnected ? "Connected" : "Connect Wallet"}
              </span>
            </div>
            <div className="kpi-sub">{net.label}</div>
          </div>
        </section>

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

        {transferredRoyalties > 0n && vault && (
          <div className="notice good">
            <div className="row-between">
              <span>
                You have{" "}
                <strong className="num">
                  {formatUnits(transferredRoyalties, decimals)} {symbol}
                </strong>{" "}
                in snapshotted royalties from a ProofPass NFT you previously sold or transferred!
              </span>
              <button
                type="button"
                className="btn small"
                disabled={busy === "withdraw-transferred"}
                onClick={() =>
                  void runTx("withdraw-transferred", "Withdrew transferred ProofPass royalties!", () =>
                    writeContractAsync({
                      address: vault,
                      abi: proofCrowdVaultAbi,
                      functionName: "withdrawTransferredRoyalties",
                      type: "legacy",
                    }),
                  )
                }
              >
                {busy === "withdraw-transferred" ? <Loader2 size={13} className="spin" /> : <Coins size={13} />}
                Withdraw Snapshotted Royalties
              </button>
            </div>
          </div>
        )}

        <div className="split-pane">
          <div className="stack">
            <section className="card stack">
              <div>
                <h2>
                  <Ticket size={17} color="var(--cyan)" /> Your ProofPass NFTs
                </h2>
                <p className="sub">Claim accrued service royalties, transfer NFT stakes, or trigger Rage-Quit refunds.</p>
              </div>

              {!isConnected ? (
                <div className="subcard empty">
                  <Wallet size={24} style={{ opacity: 0.5, marginBottom: 8 }} />
                  <div>Connect your wallet to inspect owned ProofPassNFT positions.</div>
                </div>
              ) : passes.length === 0 ? (
                <div className="subcard empty">
                  <Ticket size={24} style={{ opacity: 0.5, marginBottom: 8 }} />
                  <div>No ProofPassNFTs held by this wallet yet. Back a campaign to mint one.</div>
                </div>
              ) : (
                <div className="stack" style={{ gap: 12 }}>
                  {passes.map((p) => (
                    <div key={p.passId.toString()} className="subcard stack" style={{ gap: 10 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <Ticket size={14} color="var(--cyan)" /> ProofPass #{p.passId.toString()} · Campaign #
                          {p.campaignId.toString()}
                        </strong>
                        {p.refunded ? (
                          <span className="status-pill warn">Rage-Quit Refunded</span>
                        ) : p.rageQuitEligible ? (
                          <span className="status-pill warn">Rage-Quit Eligible</span>
                        ) : (
                          <span className="status-pill good">Active Position</span>
                        )}
                      </div>

                      <div className="kpi-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                        <div>
                          <div className="kpi-label">Escrowed Stake</div>
                          <div className="num" style={{ fontWeight: 700, fontSize: 17, marginTop: 2 }}>
                            {formatUnits(p.amount, decimals)} {symbol}
                          </div>
                        </div>
                        <div>
                          <div className="kpi-label">Pending Royalties</div>
                          <div className="num" style={{ fontWeight: 700, fontSize: 17, marginTop: 2, color: "var(--good)" }}>
                            {formatUnits(p.pendingRoyalties, decimals)} {symbol}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn small"
                          disabled={!vault || p.pendingRoyalties === 0n || busy === `claim-${p.passId}`}
                          onClick={() =>
                            vault &&
                            void runTx(`claim-${p.passId}`, `Claimed royalties for ProofPass #${p.passId}`, () =>
                              writeContractAsync({
                                address: vault,
                                abi: proofCrowdVaultAbi,
                                functionName: "claimRoyalties",
                                args: [p.passId],
                                type: "legacy",
                              }),
                            )
                          }
                        >
                          {busy === `claim-${p.passId}` ? <Loader2 size={13} className="spin" /> : <Coins size={13} />}
                          Claim Royalties
                        </button>

                        {p.rageQuitEligible && !p.refunded && vault && (
                          <button
                            type="button"
                            className="btn danger small"
                            disabled={busy === `rq-${p.passId}`}
                            onClick={() =>
                              void runTx(`rq-${p.passId}`, `Rage-Quit refund completed for Pass #${p.passId}!`, () =>
                                writeContractAsync({
                                  address: vault,
                                  abi: proofCrowdVaultAbi,
                                  functionName: "rageQuit",
                                  args: [p.passId],
                                  type: "legacy",
                                }),
                              )
                            }
                          >
                            {busy === `rq-${p.passId}` ? <Loader2 size={13} className="spin" /> : <Flame size={13} />}
                            Execute Rage-Quit Refund
                          </button>
                        )}
                      </div>

                      {!p.refunded && passNft && userAddress && (
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <input
                            className="field"
                            style={{ flex: "1 1 200px" }}
                            placeholder="Recipient 0x... (safely transfers NFT)"
                            value={transferTo[p.passId.toString()] ?? ""}
                            onChange={(e) =>
                              setTransferTo((prev) => ({ ...prev, [p.passId.toString()]: e.target.value }))
                            }
                          />
                          <button
                            type="button"
                            className="btn secondary small"
                            disabled={!transferTo[p.passId.toString()] || busy === `xfer-${p.passId}`}
                            onClick={() =>
                              void runTx(`xfer-${p.passId}`, `Transferred ProofPass #${p.passId}`, () =>
                                writeContractAsync({
                                  address: passNft,
                                  abi: proofPassNftAbi,
                                  functionName: "transferFrom",
                                  args: [userAddress, transferTo[p.passId.toString()] as Address, p.passId],
                                  type: "legacy",
                                }),
                              )
                            }
                          >
                            <ArrowRightLeft size={13} /> Transfer Pass
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="card stack">
              <div>
                <h2>
                  <Send size={17} color="var(--cyan)" /> Customer Service Payment Simulator
                </h2>
                <p className="sub">
                  Pay a campaign for API/SaaS usage via <code>payForService</code>. Collector royalties route
                  automatically to ProofPassNFT holders.
                </p>
              </div>
              <form onSubmit={handlePayForService} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end" }}>
                <label className="field-label" style={{ width: 120 }}>
                  Campaign ID
                  <input
                    className="field"
                    type="number"
                    min="1"
                    value={serviceCampaignId}
                    onChange={(e) => setServiceCampaignId(e.target.value)}
                  />
                </label>
                <label className="field-label" style={{ width: 160 }}>
                  Payment ({symbol})
                  <input
                    className="field"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={serviceAmount}
                    onChange={(e) => setServiceAmount(e.target.value)}
                  />
                </label>
                <motion.button
                  type="submit"
                  className="btn"
                  whileTap={{ scale: 0.97 }}
                  disabled={!isConnected || !vault || busy === "service"}
                >
                  {busy === "service" ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                  {busy === "service" ? "Paying..." : "Pay for Service"}
                </motion.button>
              </form>
            </section>
          </div>

          <section className="card stack">
            <div>
              <h2>
                <Activity size={17} color="var(--cyan)" /> Linear Streaming Payroll (Live Ticker)
              </h2>
              <p className="sub">
                Unlocked contributor allocations stream continuously per second from ProofCrowdVault.
              </p>
            </div>

            {!isConnected ? (
              <div className="subcard empty">
                <Activity size={24} style={{ opacity: 0.5, marginBottom: 8 }} />
                <div>Connect your contributor wallet to view live payroll streams.</div>
              </div>
            ) : streams.length === 0 ? (
              <div className="subcard empty">
                <Activity size={24} style={{ opacity: 0.5, marginBottom: 8 }} />
                <div>No contributor payroll streams belong to this wallet yet.</div>
              </div>
            ) : (
              <div className="stack" style={{ gap: 12 }}>
                {streams.map((s) => {
                  const totalNum = Number(formatUnits(s.totalAmount, decimals));
                  const claimedNum = Number(formatUnits(s.claimedAmount, decimals));
                  const start = Number(s.startTime);
                  const dur = Number(s.duration);
                  const elapsed = Math.max(0, nowSec - start);
                  const progressRatio = dur <= 0 ? 1 : Math.min(1, elapsed / dur);
                  const liveVestedTotal = totalNum * progressRatio;
                  const liveClaimable = Math.max(
                    Number(formatUnits(s.vestedClaimable, decimals)),
                    Math.max(0, liveVestedTotal - claimedNum),
                  );
                  const pct = Math.min(100, Math.round(progressRatio * 100));
                  const remainingSec = Math.max(0, Math.ceil(start + dur - nowSec));

                  return (
                    <div key={s.streamId.toString()} className="subcard stack" style={{ gap: 10 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <strong>
                          Stream #{s.streamId.toString()} · Campaign #{s.campaignId.toString()} (M
                          {(s.milestoneIndex + 1n).toString()})
                        </strong>
                        <span className={`status-pill ${remainingSec === 0 ? "good" : "info"}`}>
                          {remainingSec === 0 ? "Fully Vested" : `${remainingSec}s remaining`}
                        </span>
                      </div>

                      <div>
                        <div className="kpi-label">Live Vested Claimable</div>
                        <div className="total num" style={{ color: "var(--cyan)", marginTop: 4 }}>
                          {liveClaimable.toFixed(6)} <small>{symbol}</small>
                        </div>
                      </div>

                      <div className="progress">
                        <span style={{ width: `${pct}%` }} />
                      </div>

                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }} className="fine num">
                        <span>
                          Vested {pct}% ({liveVestedTotal.toFixed(4)} / {totalNum.toFixed(4)} {symbol})
                        </span>
                        <span>
                          Claimed {claimedNum.toFixed(4)} {symbol}
                        </span>
                      </div>

                      <motion.button
                        type="button"
                        className="btn small"
                        whileTap={{ scale: 0.97 }}
                        disabled={!vault || liveClaimable <= 0 || busy === `stream-${s.streamId}`}
                        onClick={() =>
                          vault &&
                          void runTx(`stream-${s.streamId}`, `Claimed payroll stream #${s.streamId}`, () =>
                            writeContractAsync({
                              address: vault,
                              abi: proofCrowdVaultAbi,
                              functionName: "claimPayroll",
                              args: [s.streamId],
                              type: "legacy",
                            }),
                          )
                        }
                      >
                        {busy === `stream-${s.streamId}` ? (
                          <Loader2 size={13} className="spin" />
                        ) : (
                          <Coins size={13} />
                        )}
                        Claim Vested Payroll
                      </motion.button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
