"use client";

import { useEffect, useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { motion } from "framer-motion";
import { Menu, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "wagmi";
import { CommandPalette } from "@/components/CommandPalette";
import { networks } from "@/lib/env";
import { useNetwork } from "@/lib/network";

const navItems = [
  { href: "/", label: "Campaigns" },
  { href: "/launch", label: "Launch" },
  { href: "/passports", label: "Passports" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/arena", label: "Arena" },
];

export function Header() {
  const pathname = usePathname();
  const { net, select, switchingTo, switchError } = useNetwork();
  const { chainId, isConnected } = useAccount();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const wrongChain = isConnected && chainId !== net.chain.id;

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <>
      <header className="topbar">
        <div className="shell topbar-inner">
          <div className="topbar-left">
            <Link href="/" className="brand" aria-label="Stableon ProofCrowd home">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="2" y="2" width="20" height="20" rx="6" fill="#ffffff" />
                <path d="M8 9.5C8 8.67 8.67 8 9.5 8H14.5C15.33 8 16 8.67 16 9.5V10.5H10.5V13.5H16V14.5C16 15.33 15.33 16 14.5 16H9.5C8.67 16 8 15.33 8 14.5V9.5Z" fill="#06070a" />
              </svg>
              <span>Stableon</span>
            </Link>

            <nav className="nav desktop-only" aria-label="Primary">
              {navItems.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="nav-link"
                    aria-current={active ? "page" : undefined}
                  >
                    {item.label}
                    {active && (
                      <motion.span
                        layoutId="nav-underline"
                        className="nav-underline"
                        transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                      />
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="topbar-right">
            <button
              type="button"
              className="icon-btn desktop-only"
              onClick={() => setCmdOpen(true)}
              aria-label="Open command menu (Ctrl+K)"
              title="Command menu (Ctrl+K)"
            >
              <Search size={15} />
            </button>

            {networks.length > 1 && (
              <div className="seg desktop-only" role="radiogroup" aria-label="Network">
                {networks.map((n) => (
                  <button
                    key={n.key}
                    type="button"
                    role="radio"
                    aria-checked={net.key === n.key}
                    disabled={switchingTo !== null}
                    onClick={() => select(n.key)}
                  >
                    {n.key === "aevum" ? "Aevum" : "Local"}
                  </button>
                ))}
              </div>
            )}

            <ConnectButton showBalance={false} chainStatus="icon" accountStatus="address" />

            <button
              type="button"
              className="icon-btn mobile-only"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X size={16} /> : <Menu size={16} />}
            </button>
          </div>
        </div>
      </header>

      {mobileOpen && (
        <div className="mobile-drawer mobile-only">
          <div className="shell stack">
            <nav className="mobile-nav-list" aria-label="Mobile navigation">
              {navItems.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="mobile-nav-link"
                    aria-current={active ? "page" : undefined}
                  >
                    <span>{item.label}</span>
                    {active && <span className="status-pill info">Current</span>}
                  </Link>
                );
              })}
            </nav>
            {networks.length > 1 && (
              <div className="seg" role="radiogroup" aria-label="Network">
                {networks.map((n) => (
                  <button
                    key={n.key}
                    type="button"
                    role="radio"
                    aria-checked={net.key === n.key}
                    disabled={switchingTo !== null}
                    onClick={() => select(n.key)}
                  >
                    {n.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {(wrongChain || switchError) && (
        <div className="banner">
          <div className="shell">
            <span>
              {switchError ??
                `Wallet is on chain ${chainId}. Switch to ${net.label} (${net.chain.id}) to sign transactions.`}
            </span>
            <button type="button" className="btn small" onClick={() => select(net.key)}>
              Switch to {net.label}
            </button>
          </div>
        </div>
      )}

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </>
  );
}
