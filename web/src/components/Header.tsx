"use client";

import { useEffect, useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { motion } from "framer-motion";
import { Compass, Rocket, Search, ShieldAlert, ShieldCheck, UserCheck, Wallet } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "wagmi";
import { CommandPalette } from "@/components/CommandPalette";
import { GitHubIcon } from "@/components/Icons";
import { networks, repoUrl } from "@/lib/env";
import { useNetwork } from "@/lib/network";

const navItems = [
  { href: "/", label: "Campaigns", icon: Compass },
  { href: "/launch", label: "Launch", icon: Rocket },
  { href: "/passports", label: "ERC-8004", icon: UserCheck },
  { href: "/portfolio", label: "Portfolio", icon: Wallet },
  { href: "/arena", label: "Red-Team", icon: ShieldAlert },
];

export function Header() {
  const pathname = usePathname();
  const { net, select, switchingTo, switchError } = useNetwork();
  const { chainId, isConnected } = useAccount();
  const [cmdOpen, setCmdOpen] = useState(false);
  const wrongChain = isConnected && chainId !== net.chain.id;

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
        <div className="shell">
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true">
              <ShieldCheck size={16} strokeWidth={2.4} />
            </span>
            <span className="brand-name">Stableon</span>
            <span className="brand-badge">ProofCrowd</span>
          </Link>

          <nav className="nav" aria-label="Primary">
            {navItems.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="nav-link"
                  aria-current={active ? "page" : undefined}
                >
                  {active && (
                    <motion.span
                      layoutId="nav-active-pill"
                      className="nav-active-pill"
                      transition={{ type: "spring", stiffness: 450, damping: 35 }}
                    />
                  )}
                  <Icon size={14} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="topbar-end">
            <button
              type="button"
              className="cmd-trigger"
              onClick={() => setCmdOpen(true)}
              aria-label="Open command menu"
            >
              <Search size={13} />
              <span className="kbd">Ctrl K</span>
            </button>

            {networks.length > 1 && (
              <div className="net-switch" role="radiogroup" aria-label="Network">
                {networks.map((n) => (
                  <button
                    key={n.key}
                    type="button"
                    role="radio"
                    aria-checked={net.key === n.key}
                    disabled={switchingTo !== null}
                    onClick={() => select(n.key)}
                  >
                    <span className={`net-dot ${n.key}`} />
                    {n.label}
                  </button>
                ))}
              </div>
            )}

            <a
              href={repoUrl}
              target="_blank"
              rel="noreferrer"
              className="gh-link"
              aria-label="GitHub repository"
              title="View source on GitHub"
            >
              <GitHubIcon size={16} />
            </a>

            <ConnectButton showBalance={false} chainStatus="icon" />
          </div>
        </div>
      </header>

      {(wrongChain || switchError) && (
        <div className="banner">
          <div className="shell">
            <span>
              {switchError ??
                `Wallet is on chain ${chainId}. Switch to ${net.label} (${net.chain.id}) to sign transactions.`}
            </span>
            <button type="button" className="btn small warn" onClick={() => select(net.key)}>
              Switch to {net.label}
            </button>
          </div>
        </div>
      )}

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </>
  );
}
