"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, ChevronDown, ExternalLink, Settings2, Unplug } from "lucide-react";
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
    <div
      className={`card ${configured ? "info" : ""}`}
      style={{ padding: "12px 18px", borderRadius: 14 }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {configured ? (
            <CheckCircle2 size={16} color="var(--good)" />
          ) : (
            <Unplug size={16} color="var(--warn)" />
          )}
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>
            {configured
              ? `${net.label} (${net.chain.id}) · Settlement: ${symbol}`
              : `No contracts linked on ${net.label} (${net.chain.id})`}
          </span>
          {configured && vault && (
            <span className="pill mono" style={{ fontSize: 11.5, padding: "3px 9px" }}>
              Vault: {vault.slice(0, 6)}…{vault.slice(-4)}
              {net.hasExplorer && (
                <a
                  href={addressUrl(vault)}
                  target="_blank"
                  rel="noreferrer"
                  style={{ display: "inline-flex", alignItems: "center" }}
                >
                  <ExternalLink size={11} />
                </a>
              )}
            </span>
          )}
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
          <span>{editing ? "Close" : configured ? "Contracts" : "Link Contracts"}</span>
          <ChevronDown
            size={13}
            style={{
              transform: editing ? "rotate(180deg)" : "rotate(0deg)",
              transition: "transform 0.16s ease",
            }}
          />
        </button>
      </div>

      <AnimatePresence initial={false}>
        {editing && (
          <motion.form
            onSubmit={handleSave}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            style={{ overflow: "hidden" }}
          >
            <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--line)", display: "grid", gap: 10 }}>
              <div className="grid-2">
                <label className="field-label">
                  <span>ERC8004Registry Address</span>
                  <input
                    className="field"
                    placeholder="0x..."
                    value={regInput}
                    onChange={(e) => setRegInput(e.target.value)}
                  />
                </label>
                <label className="field-label">
                  <span>ProofPassNFT Address</span>
                  <input
                    className="field"
                    placeholder="0x..."
                    value={nftInput}
                    onChange={(e) => setNftInput(e.target.value)}
                  />
                </label>
              </div>
              <label className="field-label">
                <span>ProofCrowdVault Address</span>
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
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  );
}
