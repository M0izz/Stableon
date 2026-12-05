"use client";

import { useCallback, useEffect, useState } from "react";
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
  duration: bigint;
}

export default function PortfolioPage() {
  const { net } = useNetwork();
  const { passNft, vault } = useProofCrowdAddresses();
  const { address: userAddress, isConnected } = useAccount();
  const publicClient = usePublicClient({ chainId: net.chain.id });
  const { writeContractAsync } = useWriteContract();
  const { address: tokenAddress, decimals, symbol } = useToken();

  const [passes, setPasses] = useState<PassItem[]>([]);
  const [streams, setStreams] = useState<StreamItem[]>([]);
  const [transferredRoyalties, setTransferredRoyalties] = useState<bigint>(0n);
  const [transferTo, setTransferTo] = useState<Record<string, string>>({});
  const [serviceCampaignId, setServiceCampaignId] = useState("1");
  const [serviceAmount, setServiceAmount] = useState("25");
  const [notice, setNotice] = useState<{ kind: "good" | "bad"; text: string; hash?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadPortfolio = useCallback(async () => {
    if (!publicClient || !vault || !passNft || !userAddress) return;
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
            duration: s.duration,
          });
        }
      }
      setStreams(myStreams);
    } catch (err) {
      console.error(err);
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
    await runTx("service", `Paid ${serviceAmount} ${symbol} to Campaign #${serviceCampaignId} (royalties streamed to ProofPass holders!)`, async () => {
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
    });
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Digital Ownership · Payroll & Vesting</p>
          <h1>ProofPass NFTs, Royalties & Streaming Payroll</h1>
          <p className="lede">
            Claim real-time <code>{symbol}</code> revenue shares from your <code>ProofPass</code> NFTs, transfer ownership
            fluidly, trigger anti-rug Rage-Quit refunds, or stream contributor payroll.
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

      {transferredRoyalties > 0n && vault && (
        <div className="notice good">
          <div className="row-between">
            <span>
              Pre-transfer royalties saved from sold ProofPass NFTs:{" "}
              <strong>
                {formatUnits(transferredRoyalties, decimals)} {symbol}
              </strong>
            </span>
            <button
              type="button"
              className="btn small"
              disabled={busy === "withdraw-trans"}
              onClick={() =>
                runTx("withdraw-trans", "Withdrew saved pre-transfer royalties.", () =>
                  writeContractAsync({
                    address: vault,
                    abi: proofCrowdVaultAbi,
                    functionName: "withdrawTransferredRoyalties",
                    type: "legacy",
                  }),
                )
              }
            >
              Withdraw
            </button>
          </div>
        </div>
      )}

      <div className="grid-2">
        <section className="card stack">
          <h2>My ProofPass Ownership NFTs</h2>
          {!isConnected ? (
            <p className="sub">Connect your wallet to load owned ProofPass NFTs.</p>
          ) : passes.length === 0 ? (
            <p className="sub">You don&apos;t own any ProofPass NFTs yet. Fund a campaign on the home page to mint one.</p>
          ) : (
            passes.map((p) => (
              <div
                key={p.passId.toString()}
                style={{ padding: 14, borderRadius: 12, border: "1px solid var(--line-strong)", display: "grid", gap: 10 }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>
                    ProofPass #{p.passId.toString()} · Campaign #{p.campaignId.toString()}
                  </strong>
                  <span className="pill mono">
                    Stake: {formatUnits(p.amount, decimals)} {symbol}
                  </span>
                </div>
                <div className="fine">
                  Pending Revenue Royalties:{" "}
                  <strong className="mono">
                    {formatUnits(p.pendingRoyalties, decimals)} {symbol}
                  </strong>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {vault && (
                    <button
                      type="button"
                      className="btn small"
                      disabled={p.pendingRoyalties === 0n || busy === `claim-${p.passId}`}
                      onClick={() =>
                        runTx(`claim-${p.passId}`, `Claimed ${symbol} royalties for ProofPass #${p.passId}.`, () =>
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
                      Claim Royalties
                    </button>
                  )}
                  {vault && p.rageQuitEligible && (
                    <button
                      type="button"
                      className="btn small warn"
                      disabled={busy === `rq-${p.passId}`}
                      onClick={() =>
                        runTx(`rq-${p.passId}`, `Rage-Quit executed! Unspent ${symbol} returned.`, () =>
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
                      Rage-Quit & Reclaim {symbol}
                    </button>
                  )}
                </div>
                {passNft && userAddress && (
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      className="field"
                      placeholder="Transfer ProofPass NFT to 0x..."
                      value={transferTo[p.passId.toString()] ?? ""}
                      onChange={(e) =>
                        setTransferTo((prev) => ({ ...prev, [p.passId.toString()]: e.target.value }))
                      }
                    />
                    <button
                      type="button"
                      className="btn small secondary"
                      disabled={busy === `xfer-${p.passId}`}
                      onClick={() =>
                        runTx(`xfer-${p.passId}`, `Transferred ProofPass #${p.passId}.`, () =>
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
                      Transfer
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </section>

        <div className="stack">
          <section className="card stack">
            <h2>My Contributor Payroll Streams</h2>
            {streams.length === 0 ? (
              <p className="sub">No active vesting/payroll streams assigned to your wallet yet.</p>
            ) : (
              streams.map((s) => (
                <div
                  key={s.streamId.toString()}
                  style={{ padding: 14, borderRadius: 12, border: "1px solid var(--line-strong)", display: "grid", gap: 8 }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <strong>
                      Stream #{s.streamId.toString()} · Campaign #{s.campaignId.toString()} M{Number(s.milestoneIndex) + 1}
                    </strong>
                    <span className="mono">
                      {formatUnits(s.claimedAmount, decimals)} / {formatUnits(s.totalAmount, decimals)} {symbol}
                    </span>
                  </div>
                  {vault && (
                    <button
                      type="button"
                      className="btn small"
                      disabled={s.vestedClaimable === 0n || busy === `stream-${s.streamId}`}
                      onClick={() =>
                        runTx(`stream-${s.streamId}`, `Claimed vested payroll in ${symbol}!`, () =>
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
                      Claim Vested ({formatUnits(s.vestedClaimable, decimals)} {symbol})
                    </button>
                  )}
                </div>
              ))
            )}
          </section>

          <form onSubmit={handlePayForService} className="card stack">
            <h2>Simulate Customer Payment (Revenue Flywheel)</h2>
            <p className="sub">
              Pay a shipped campaign&apos;s API/product in <code>{symbol}</code> and watch ProofPass holders earn
              instant pro-rata royalties.
            </p>
            <div className="grid-2">
              <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                <span>Campaign ID</span>
                <input
                  className="field"
                  type="number"
                  value={serviceCampaignId}
                  onChange={(e) => setServiceCampaignId(e.target.value)}
                />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                <span>Payment ({symbol})</span>
                <input
                  className="field"
                  type="number"
                  value={serviceAmount}
                  onChange={(e) => setServiceAmount(e.target.value)}
                />
              </label>
            </div>
            <button type="submit" className="btn secondary" disabled={!isConnected || !vault || busy === "service"}>
              Pay Service & Stream Royalties
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
