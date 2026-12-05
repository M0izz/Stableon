"use client";

import { useState } from "react";
import { isAddress } from "viem";
import { addressUrl } from "@aevum-kit/aevum";
import { useNetwork } from "@/lib/network";
import { useProofCrowdAddresses } from "@/lib/useAddresses";
import { useToken } from "./useToken";

export function ContractConfigBanner() {
  const { net } = useNetwork();
  const { registry, passNft, vault, configured, saveOverrides, clearOverrides } = useProofCrowdAddresses();
  const { symbol } = useToken();
  const [editing, setEditing] = useState(false);
  const [regInput, setRegInput] = useState(registry ?? "");
  const [nftInput, setNftInput] = useState(passNft ?? "");
  const [vaultInput, setVaultInput] = useState(vault ?? "");
  const [err, setErr] = useState<string | null>(null);

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!isAddress(regInput.trim()) || !isAddress(nftInput.trim()) || !isAddress(vaultInput.trim())) {
      setErr("All three addresses must be valid 0x EVM addresses.");
      return;
    }
    setErr(null);
    saveOverrides({
      registry: regInput.trim() as `0x${string}`,
      passNft: nftInput.trim() as `0x${string}`,
      vault: vaultInput.trim() as `0x${string}`,
    });
    setEditing(false);
  }

  return (
    <div className={`card ${configured ? "info" : ""}`} style={{ padding: "16px 20px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>
            {configured
              ? `Connected to ${net.label} (Chain ${net.chain.id}) · Token: ${symbol}`
              : `No ProofCrowd contracts configured for ${net.label} (Chain ${net.chain.id})`}
          </div>
          {configured && (
            <div className="fine mono" style={{ marginTop: 4 }}>
              Vault:{" "}
              {net.hasExplorer && vault ? (
                <a href={addressUrl(vault)} target="_blank" rel="noreferrer">
                  {vault}
                </a>
              ) : (
                vault
              )}{" "}
              · Registry: {registry?.slice(0, 10)}… · ProofPass: {passNft?.slice(0, 10)}…
            </div>
          )}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="btn small secondary"
            onClick={() => {
              setRegInput(registry ?? "");
              setNftInput(passNft ?? "");
              setVaultInput(vault ?? "");
              setEditing((v) => !v);
            }}
          >
            {editing ? "Close" : configured ? "Change Contracts" : "Set Contract Addresses"}
          </button>
        </div>
      </div>

      {editing && (
        <form onSubmit={handleSave} style={{ marginTop: 14, display: "grid", gap: 10 }}>
          <div className="grid-2">
            <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
              <span className="muted">ERC8004Registry</span>
              <input
                className="field"
                placeholder="0x..."
                value={regInput}
                onChange={(e) => setRegInput(e.target.value)}
              />
            </label>
            <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
              <span className="muted">ProofPassNFT</span>
              <input
                className="field"
                placeholder="0x..."
                value={nftInput}
                onChange={(e) => setNftInput(e.target.value)}
              />
            </label>
          </div>
          <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
            <span className="muted">ProofCrowdVault</span>
            <input
              className="field"
              placeholder="0x..."
              value={vaultInput}
              onChange={(e) => setVaultInput(e.target.value)}
            />
          </label>
          {err && <div className="notice bad">{err}</div>}
          <div style={{ display: "flex", gap: 8 }}>
            <button type="submit" className="btn small">
              Save for {net.label}
            </button>
            <button
              type="button"
              className="btn small ghost"
              onClick={() => {
                clearOverrides();
                setEditing(false);
              }}
            >
              Reset to .env
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
