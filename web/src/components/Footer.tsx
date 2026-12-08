"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink, PlusCircle } from "lucide-react";
import { addressUrl, aevumTestnet } from "@aevum-kit/aevum";
import { useAccount } from "wagmi";
import { repoUrl } from "@/lib/env";
import { useNetwork } from "@/lib/network";
import { useProofCrowdAddresses } from "@/lib/useAddresses";

export function Footer() {
  const { net } = useNetwork();
  const { vault, registry } = useProofCrowdAddresses();
  const { address, isConnected } = useAccount();
  const [copied, setCopied] = useState(false);
  const [chainNote, setChainNote] = useState<string | null>(null);

  async function addAevum() {
    const eth = (
      window as unknown as {
        ethereum?: { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
      }
    ).ethereum;
    if (!eth) {
      setChainNote("Install or unlock a browser wallet to add Aevum.");
      return;
    }
    try {
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: `0x${aevumTestnet.id.toString(16)}`,
            chainName: aevumTestnet.name,
            nativeCurrency: aevumTestnet.nativeCurrency,
            rpcUrls: [...aevumTestnet.rpcUrls.default.http],
            blockExplorerUrls: aevumTestnet.blockExplorers?.default ? [aevumTestnet.blockExplorers.default.url] : [],
          },
        ],
      });
      setChainNote("Aevum Testnet (44005) added.");
    } catch {
      setChainNote("Wallet rejected network request.");
    }
  }

  return (
    <footer className="footer">
      <div className="shell footer-inner">
        <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <strong style={{ color: "var(--text)" }}>Stableon ProofCrowd</strong>
          <span>
            {net.label} ({net.chain.id})
          </span>
          {chainNote && <span style={{ color: "var(--accent)" }}>{chainNote}</span>}
        </div>

        <div className="footer-links">
          <button type="button" className="btn ghost small" onClick={() => void addAevum()}>
            <PlusCircle size={13} /> Add Aevum (44005)
          </button>

          {isConnected && address && (
            <button
              type="button"
              className="btn ghost small"
              onClick={async () => {
                await navigator.clipboard.writeText(`/faucet ${address}`);
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              }}
            >
              {copied ? <Check size={13} color="var(--good)" /> : <Copy size={13} />}
              {copied ? "Copied /faucet" : "Copy /faucet cmd"}
            </button>
          )}

          {vault && net.hasExplorer && (
            <a href={addressUrl(vault)} target="_blank" rel="noreferrer">
              Vault <ExternalLink size={11} style={{ verticalAlign: "-1px" }} />
            </a>
          )}
          {registry && net.hasExplorer && (
            <a href={addressUrl(registry)} target="_blank" rel="noreferrer">
              Registry <ExternalLink size={11} style={{ verticalAlign: "-1px" }} />
            </a>
          )}
          <a href="/.well-known/agent.json" target="_blank" rel="noreferrer">
            Agent Card
          </a>
          <a href={repoUrl} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
      </div>
    </footer>
  );
}
