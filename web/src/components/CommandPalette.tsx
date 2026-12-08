"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Compass,
  ExternalLink,
  Rocket,
  Search,
  ShieldAlert,
  UserCheck,
  Wallet,
} from "lucide-react";
import { links } from "@aevum-kit/aevum";
import { networks, repoUrl } from "@/lib/env";
import { useNetwork } from "@/lib/network";

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const { net, select } = useNetwork();
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const actions = useMemo(
    () => [
      { id: "nav-home", label: "Explore Campaigns & Escrow", group: "Navigate", icon: Compass, run: () => router.push("/") },
      { id: "nav-launch", label: "Launch New ProofCrowd Campaign", group: "Navigate", icon: Rocket, run: () => router.push("/launch") },
      { id: "nav-passports", label: "ERC-8004 Passports & CoP Verifier", group: "Navigate", icon: UserCheck, run: () => router.push("/passports") },
      { id: "nav-portfolio", label: "ProofPass Royalties & Payroll Streams", group: "Navigate", icon: Wallet, run: () => router.push("/portfolio") },
      { id: "nav-arena", label: "Red-Team Security Arena", group: "Navigate", icon: ShieldAlert, run: () => router.push("/arena") },
      ...networks.map((n) => ({
        id: `net-${n.key}`,
        label: `Switch Network → ${n.label} (${n.chain.id})${net.key === n.key ? " [Active]" : ""}`,
        group: "Network",
        icon: ArrowRight,
        run: () => select(n.key),
      })),
      {
        id: "ext-explorer",
        label: "Open Aevum Blockscout Explorer",
        group: "External",
        icon: ExternalLink,
        run: () => window.open(links.explorer, "_blank", "noreferrer"),
      },
      {
        id: "ext-faucet",
        label: "Open QDay Web Faucet",
        group: "External",
        icon: ExternalLink,
        run: () => window.open(links.faucetWeb, "_blank", "noreferrer"),
      },
      {
        id: "ext-github",
        label: "View Source Repository on GitHub",
        group: "External",
        icon: ExternalLink,
        run: () => window.open(repoUrl, "_blank", "noreferrer"),
      },
    ],
    [router, net.key, select],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((a) => a.label.toLowerCase().includes(q) || a.group.toLowerCase().includes(q));
  }, [actions, query]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="cmd-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
        >
          <motion.div
            className="cmd-dialog"
            initial={{ opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -8 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cmd-input-wrap">
              <Search size={16} color="var(--text-muted)" />
              <input
                autoFocus
                className="cmd-input"
                placeholder="Jump to page, switch chain, or open explorer…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") onClose();
                  if (e.key === "Enter" && filtered[0]) {
                    filtered[0].run();
                    onClose();
                  }
                }}
              />
              <span className="kbd">ESC</span>
            </div>
            <div className="cmd-list">
              {filtered.length === 0 ? (
                <div className="empty" style={{ padding: 24 }}>
                  No matching commands
                </div>
              ) : (
                filtered.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="cmd-item"
                      onClick={() => {
                        item.run();
                        onClose();
                      }}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <Icon size={15} color="var(--cyan)" />
                        <span>{item.label}</span>
                      </span>
                      <span className="tag">{item.group}</span>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
