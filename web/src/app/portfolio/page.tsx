"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, Loader2, RefreshCw } from "lucide-react";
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
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000);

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

      const passIds = Array.from({ length: Math.max(0, Number(nextPassId) - 1) }, (_, i) => BigInt(i + 1));
      const maybePasses = await Promise.all(
        passIds.map(async (pid): Promise<PassItem | null> => {
          try {
            const owner = await publicClient.readContract({
              address: passNft,
              abi: proofPassNftAbi,
              functionName: "ownerOf",
              args: [pid],
            });
            if (owner.toLowerCase() !== userAddress.toLowerCase()) return null;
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
            return {
              passId: pid,
              campaignId: pos.campaignId,
              amount: pos.amount,
              pendingRoyalties: pending,
              rageQuitEligible: rq,
              refunded: pos.refunded,
            };
          } catch {
            return null;
          }
        }),
      );
      setPasses(maybePasses.filter((p): p is PassItem => p !== null));

      const streamIds = Array.from({ length: Math.max(0, Number(nextStreamId) - 1) }, (_, i) => BigInt(i + 1));
      const maybeStreams = await Promise.all(
        streamIds.map(async (sid): Promise<StreamItem | null> => {
          const s = await publicClient.readContract({
            address: vault,
            abi: proofCrowdVaultAbi,
            functionName: "getStream",
            args: [sid],
          });
          if (s.recipient.toLowerCase() !== userAddress.toLowerCase()) return null;
          const vested = await publicClient.readContract({
            address: vault,
            abi: proofCrowdVaultAbi,
            functionName: "vestedClaimable",
            args: [sid],
          });
          return {
            streamId: sid,
            campaignId: s.campaignId,
            milestoneIndex: s.milestoneIndex,
            totalAmount: s.totalAmount,
            claimedAmount: s.claimedAmount,
            vestedClaimable: vested,
            startTime: s.startTime,
            duration: s.duration,
          };
        }),
      );
      setStreams(maybeStreams.filter((s): s is StreamItem => s !== null));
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
      `Paid ${serviceAmount} ${symbol} to Campaign #${serviceCampaignId}. Royalties routed to ProofPass holders.`,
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
            <h1>Portfolio &amp; Streaming Payroll</h1>
            <p className="lede">
              Claim revenue royalties from ProofPassNFT positions, monitor linear per-second payroll streams, simulate
              service payments, or execute Rage-Quit escrow refunds.
            </p>
          </div>
          {isConnected && configured && (
            <button type="button" className="btn secondary" disabled={loading} onClick={() => void loadPortfolio()}>
              <RefreshCw size={14} className={loading ? "spin" : ""} />
              {loading ? "Syncing" : "Refresh"}
            </button>
          )}
        </div>

        <section className="kpi-strip" aria-label="Portfolio summary">
          <div className="kpi-cell">
            <div className="kpi-label">Owned ProofPass NFTs</div>
            <div className="kpi-value">{passes.length}</div>
            <div className="kpi-sub">Revenue-share positions</div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Claimable royalties</div>
            <div className="kpi-value" style={{ color: "var(--good)" }}>
              {Number(formatUnits(totalPendingRoyalties, decimals)).toLocaleString(undefined, {
                maximumFractionDigits: 4,
              })}{" "}
              <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{symbol}</span>
            </div>
            <div className="kpi-sub">Active + transferred passes</div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Payroll streams</div>
            <div className="kpi-value" style={{ color: "var(--accent)" }}>
              {streams.length}
            </div>
            <div className="kpi-sub">Linear vesting tranches</div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Wallet status</div>
            <div className="kpi-value" style={{ fontSize: 18, paddingTop: 4 }}>
              <span className={`status-pill ${isConnected ? "good" : "warn"}`}>
                {isConnected ? "Connected" : "Connect wallet"}
              </span>
            </div>
            <div className="kpi-sub">{net.label}</div>
          </div>
        </section>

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

        {transferredRoyalties > 0n && vault && (
          <div className="notice good">
            <div className="row-between">
              <span>
                Snapshotted royalties available from transferred ProofPass NFTs:{" "}
                <strong className="num">
                  {formatUnits(transferredRoyalties, decimals)} {symbol}
                </strong>
              </span>
              <button
                type="button"
                className="btn small"
                disabled={busy === "withdraw-transferred"}
                onClick={() =>
                  void runTx("withdraw-transferred", "Withdrew transferred ProofPass royalties.", () =>
                    writeContractAsync({
                      address: vault,
                      abi: proofCrowdVaultAbi,
                      functionName: "withdrawTransferredRoyalties",
                      type: "legacy",
                    }),
                  )
                }
              >
                {busy === "withdraw-transferred" && <Loader2 size={13} className="spin" />}
                Withdraw royalties
              </button>
            </div>
          </div>
        )}

        <div className="split-pane">
          <section className="card stack">
            <div>
              <h2>ProofPass NFTs</h2>
              <p className="sub">Claim accrued royalties, transfer passes safely, or execute Rage-Quit refunds.</p>
            </div>

            {!isConnected ? (
              <div className="section-rule empty">Connect your wallet to load owned ProofPassNFT positions.</div>
            ) : passes.length === 0 ? (
              <div className="section-rule empty">No ProofPassNFTs held by this wallet.</div>
            ) : (
              <div className="section-rule ruled-list">
                {passes.map((p) => (
                  <div key={p.passId.toString()} className="ruled-row stack">
                    <div className="row-between">
                      <strong>
                        ProofPass #{p.passId.toString()} (Campaign #{p.campaignId.toString()})
                      </strong>
                      {p.refunded ? (
                        <span className="status-pill warn">Rage-Quit refunded</span>
                      ) : p.rageQuitEligible ? (
                        <span className="status-pill warn">Rage-Quit eligible</span>
                      ) : (
                        <span className="status-pill good">Active</span>
                      )}
                    </div>

                    <div className="row-between fine num">
                      <span>
                        Stake: <strong style={{ color: "var(--text)" }}>{formatUnits(p.amount, decimals)} {symbol}</strong>
                      </span>
                      <span>
                        Pending royalties:{" "}
                        <strong style={{ color: "var(--good)" }}>
                          {formatUnits(p.pendingRoyalties, decimals)} {symbol}
                        </strong>
                      </span>
                    </div>

                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn small"
                        disabled={!vault || p.pendingRoyalties === 0n || busy === `claim-${p.passId}`}
                        onClick={() =>
                          vault &&
                          void runTx(`claim-${p.passId}`, `Claimed royalties for ProofPass #${p.passId}.`, () =>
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
                        {busy === `claim-${p.passId}` && <Loader2 size={13} className="spin" />}
                        Claim royalties
                      </button>

                      {p.rageQuitEligible && !p.refunded && vault && (
                        <button
                          type="button"
                          className="btn danger small"
                          disabled={busy === `rq-${p.passId}`}
                          onClick={() =>
                            void runTx(`rq-${p.passId}`, `Rage-Quit refund executed for Pass #${p.passId}.`, () =>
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
                          {busy === `rq-${p.passId}` && <Loader2 size={13} className="spin" />}
                          Execute Rage-Quit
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
                            void runTx(`xfer-${p.passId}`, `Transferred ProofPass #${p.passId}.`, () =>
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
                          Transfer NFT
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
              <h2>Streaming Payroll</h2>
              <p className="sub">Linear per-second contributor payouts settled inside ProofCrowdVault.</p>
            </div>

            {!isConnected ? (
              <div className="section-rule empty">Connect a contributor wallet to inspect active streams.</div>
            ) : streams.length === 0 ? (
              <div className="section-rule empty">No payroll streams assigned to this wallet yet.</div>
            ) : (
              <div className="section-rule ruled-list">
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
                    <div key={s.streamId.toString()} className="ruled-row stack">
                      <div className="row-between">
                        <strong>
                          Stream #{s.streamId.toString()} (Campaign #{s.campaignId.toString()}, M
                          {(s.milestoneIndex + 1n).toString()})
                        </strong>
                        <span className={`status-pill ${remainingSec === 0 ? "good" : "info"}`}>
                          {remainingSec === 0 ? "Fully vested" : `${remainingSec}s left`}
                        </span>
                      </div>

                      <div>
                        <div className="fine">Vested claimable</div>
                        <div className="total num" style={{ color: "var(--accent)", marginTop: 2 }}>
                          {liveClaimable.toFixed(6)} <small>{symbol}</small>
                        </div>
                      </div>

                      <div className="progress">
                        <span style={{ width: `${pct}%` }} />
                      </div>

                      <div className="row-between fine num">
                        <span>
                          Vested {pct}% ({liveVestedTotal.toFixed(4)} / {totalNum.toFixed(4)} {symbol})
                        </span>
                        <span>
                          Claimed {claimedNum.toFixed(4)} {symbol}
                        </span>
                      </div>

                      <div>
                        <button
                          type="button"
                          className="btn small"
                          disabled={!vault || liveClaimable <= 0 || busy === `stream-${s.streamId}`}
                          onClick={() =>
                            vault &&
                            void runTx(`stream-${s.streamId}`, `Claimed payroll stream #${s.streamId}.`, () =>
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
                          {busy === `stream-${s.streamId}` && <Loader2 size={13} className="spin" />}
                          Claim payroll
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        <section className="card row-between" style={{ gap: 20 }}>
          <div>
            <h2>Service Revenue Simulator</h2>
            <p className="sub">
              Pay a campaign via <code>payForService</code>. Collector royalties accrue automatically to ProofPass
              holders.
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
            <label className="field-label" style={{ width: 150 }}>
              Amount ({symbol})
              <input
                className="field"
                type="number"
                min="0.01"
                step="0.01"
                value={serviceAmount}
                onChange={(e) => setServiceAmount(e.target.value)}
              />
            </label>
            <button type="submit" className="btn" disabled={!isConnected || !vault || busy === "service"}>
              {busy === "service" && <Loader2 size={14} className="spin" />}
              {busy === "service" ? "Sending" : isConnected ? "Pay for service" : "Connect wallet to pay"}
            </button>
          </form>
        </section>
      </main>
    </>
  );
}
