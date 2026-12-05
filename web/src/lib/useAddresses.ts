"use client";

import { useCallback, useEffect, useState } from "react";
import { isAddress, type Address } from "viem";
import type { ProofCrowdAddresses } from "./env";
import { useNetwork } from "./network";

const STORAGE_PREFIX = "stableon:addresses:";

export function useProofCrowdAddresses(): ProofCrowdAddresses & {
  configured: boolean;
  saveOverrides: (next: ProofCrowdAddresses) => void;
  clearOverrides: () => void;
} {
  const { net } = useNetwork();
  const [overrides, setOverrides] = useState<ProofCrowdAddresses>({});

  useEffect(() => {
    try {
      const raw = localStorage.getItem(`${STORAGE_PREFIX}${net.key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as ProofCrowdAddresses;
        setOverrides({
          registry: parsed.registry && isAddress(parsed.registry) ? parsed.registry : undefined,
          passNft: parsed.passNft && isAddress(parsed.passNft) ? parsed.passNft : undefined,
          vault: parsed.vault && isAddress(parsed.vault) ? parsed.vault : undefined,
        });
      } else {
        setOverrides({});
      }
    } catch {
      setOverrides({});
    }
  }, [net.key]);

  const saveOverrides = useCallback(
    (next: ProofCrowdAddresses) => {
      const clean: ProofCrowdAddresses = {
        registry: next.registry && isAddress(next.registry) ? (next.registry as Address) : undefined,
        passNft: next.passNft && isAddress(next.passNft) ? (next.passNft as Address) : undefined,
        vault: next.vault && isAddress(next.vault) ? (next.vault as Address) : undefined,
      };
      setOverrides(clean);
      try {
        localStorage.setItem(`${STORAGE_PREFIX}${net.key}`, JSON.stringify(clean));
      } catch {
        // ignore
      }
    },
    [net.key],
  );

  const clearOverrides = useCallback(() => {
    setOverrides({});
    try {
      localStorage.removeItem(`${STORAGE_PREFIX}${net.key}`);
    } catch {
      // ignore
    }
  }, [net.key]);

  const registry = overrides.registry ?? net.contracts.registry;
  const passNft = overrides.passNft ?? net.contracts.passNft;
  const vault = overrides.vault ?? net.contracts.vault;

  return {
    registry,
    passNft,
    vault,
    configured: Boolean(registry && passNft && vault),
    saveOverrides,
    clearOverrides,
  };
}
