"use client";

import { useState } from "react";
import { Settings2, Unplug } from "lucide-react";
import { isAddress } from "viem";
import { useNetwork } from "@/lib/network";
import { useProofCrowdAddresses } from "@/lib/useAddresses";

export function ContractConfigBanner() {
  const { net } = useNetwork();
  const { registry, passNft, vault, configured, saveOverrides, clearOverrides } = useProofCrowdAddresses();
  const [editing, setEditing] = useState(false);
  const [regInput, setRegInput] = useState(registry ?? "");
  const [nftInput, setNftInput] = useState(passNft ?? "");
  const [vaultInput, setVaultInput] = useState(vault ?? "");
  const [err, setErr] = useState<string | null>(null);

  // Stay completely hidden when contracts are already configured cleanly.
  if (configured && !editing) {
    return null;
  }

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
    <div className="shell" style={{ marginTop: 18 }}>
      <div className="card tight stack">
        <div className="row-between">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Unplug size={16} color="var(--warn)" />
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>
              No contracts linked on {net.label} ({net.chain.id})
            </span>
          </div>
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
            <Settings2 size={13} />
            {editing ? "Close" : "Link Contracts"}
          </button>
        </div>

        {editing && (
          <form onSubmit={handleSave} className="stack section-rule">
            {err && <div className="notice bad">{err}</div>}
            <div className="grid-2">
              <label className="field-label">
                ERC8004Registry
                <input className="field" value={regInput} onChange={(e) => setRegInput(e.target.value)} placeholder="0x..." />
              </label>
              <label className="field-label">
                ProofPassNFT
                <input className="field" value={nftInput} onChange={(e) => setNftInput(e.target.value)} placeholder="0x..." />
              </label>
              <label className="field-label">
                ProofCrowdVault
                <input className="field" value={vaultInput} onChange={(e) => setVaultInput(e.target.value)} placeholder="0x..." />
              </label>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="submit" className="btn small">
                Save Addresses
              </button>
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  clearOverrides();
                  setEditing(false);
                }}
              >
                Reset
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
