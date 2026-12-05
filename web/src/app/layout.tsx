import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Header } from "@/components/Header";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Stableon ProofCrowd", template: "%s · Stableon ProofCrowd" },
  description:
    "Anti-rug milestone crowdfunding, autonomous ERC-8004 contributor payroll, Post-Quantum hash-chain gates, and ProofPass Digital Ownership on QDay Aevum.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <Header />
          {children}
        </Providers>
      </body>
    </html>
  );
}
