"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "wagmi";
import { GitHubIcon } from "@/components/Icons";
import { networks, repoUrl } from "@/lib/env";
import { useNetwork } from "@/lib/network";

const navItems = [
  { href: "/", label: "Campaigns" },
  { href: "/launch", label: "Launch" },
  { href: "/passports", label: "ERC-8004 & CoP" },
  { href: "/portfolio", label: "ProofPass & Payroll" },
  { href: "/arena", label: "Red-Team Arena" },
];

export function Header() {
  const pathname = usePathname();
  const { net, select, switchingTo, switchError } = useNetwork();
  const { chainId, isConnected } = useAccount();
  const wrongChain = isConnected && chainId !== net.chain.id;

  return (
    <>
      <header className="topbar">
        <div className="shell">
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-name">Stableon ProofCrowd</span>
          </Link>
          <nav className="nav" aria-label="Primary">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={pathname === item.href ? "page" : undefined}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="topbar-end">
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
              {switchError ?? `Your wallet is on chain ${chainId}. Switch to ${net.label} (${net.chain.id}) to interact.`}
            </span>
            <button type="button" className="btn small warn" onClick={() => select(net.key)}>
              Switch to {net.label}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
