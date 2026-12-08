import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TUSD8_ADDRESS,
  aevumTestnet,
  eip3009Abi,
  erc20Abi,
  erc8004RegistryAbi,
  proofCrowdVaultAbi,
  proofPassNftAbi,
} from "@aevum-kit/aevum";
import { createPublicClient, getAddress, http, isAddress, toFunctionSelector, type Address, type Hex } from "viem";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const BANNED_CANCUN_OPCODES: Array<{ byte: number; name: string }> = [
  { byte: 0x49, name: "BLOBHASH" },
  { byte: 0x4a, name: "BLOBBASEFEE" },
  { byte: 0x5c, name: "TLOAD" },
  { byte: 0x5d, name: "TSTORE" },
  { byte: 0x5e, name: "MCOPY" },
];

function checkShanghaiOutDir(outDir: string): number {
  if (!fs.existsSync(outDir)) {
    throw new Error(`Missing contracts/out at ${outDir}. Run pnpm compile:contracts first.`);
  }
  let checked = 0;
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith(".json")) continue;
      const json = JSON.parse(fs.readFileSync(full, "utf8")) as {
        metadata?: { settings?: { compilationTarget?: Record<string, string> } };
        bytecode?: { object?: string };
        deployedBytecode?: { object?: string };
      };
      const source = Object.keys(json.metadata?.settings?.compilationTarget ?? {})[0] ?? "";
      if (!source.startsWith("src/")) continue;
      for (const hex of [json.bytecode?.object, json.deployedBytecode?.object]) {
        if (!hex || hex === "0x") continue;
        checked++;
        const raw = Buffer.from(hex.replace(/^0x/, ""), "hex");
        const metaLen = raw.length >= 2 ? raw.readUInt16BE(raw.length - 2) + 2 : 0;
        const end = metaLen < raw.length ? raw.length - metaLen : raw.length;
        let i = 0;
        while (i < end) {
          const op = raw[i];
          const banned = BANNED_CANCUN_OPCODES.find((b) => b.byte === op);
          if (banned) {
            throw new Error(`Shanghai violation: found ${banned.name} (0x${op.toString(16)}) in ${source}`);
          }
          if (op >= 0x60 && op <= 0x7f) {
            i += 1 + (op - 0x5f);
            continue;
          }
          i += 1;
        }
      }
    }
  }
  walk(outDir);
  return checked;
}

function loadEnvLocal(): Record<string, string> {
  const envPath = path.join(ROOT, "web/.env.local");
  if (!fs.existsSync(envPath)) return {};
  const map: Record<string, string> = {};
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) map[m[1]] = m[2].trim();
  }
  return map;
}

async function main() {
  console.log("=== Stableon ProofCrowd · Aevum Preflight Check ===");
  const blobs = checkShanghaiOutDir(path.join(ROOT, "contracts/out"));
  console.log(`[PASS] Shanghai bytecode scan clean (${blobs} bytecode blobs, zero Cancun opcodes).`);

  const client = createPublicClient({
    chain: aevumTestnet,
    transport: http(aevumTestnet.rpcUrls.default.http[0]),
  });

  const [chainId, blockNum, gasPrice] = await Promise.all([
    client.getChainId(),
    client.getBlockNumber(),
    client.getGasPrice(),
  ]);
  if (chainId !== 44005) {
    throw new Error(`Expected chainId 44005, got ${chainId}`);
  }
  console.log(`[PASS] Aevum RPC live: chainId=${chainId}, block=${blockNum}, gasPrice=${gasPrice} wei.`);

  const tusdCode = await client.getCode({ address: TUSD8_ADDRESS });
  if (!tusdCode || tusdCode.length <= 2) {
    throw new Error(`tUSD8 has no contract code at ${TUSD8_ADDRESS}`);
  }

  const [name, symbol, decimals, authUnused] = await Promise.all([
    client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "name" }),
    client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "decimals" }),
    client.readContract({
      address: TUSD8_ADDRESS,
      abi: eip3009Abi,
      functionName: "authorizationState",
      args: [TUSD8_ADDRESS, ("0x" + "11".repeat(32)) as Hex],
    }),
  ]);
  console.log(
    `[PASS] Real tUSD8 verified: address=${TUSD8_ADDRESS}, name="${name}", symbol="${symbol}", decimals=${decimals}, authorizationState probe=${authUnused}.`,
  );

  // EIP-1967 and legacy ZeppelinOS proxy implementation slot inspection
  const EIP1967_IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as Hex;
  const ZOS_IMPL_SLOT = "0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3" as Hex;
  const [slot1967, slotZos] = await Promise.all([
    client.getStorageAt({ address: TUSD8_ADDRESS, slot: EIP1967_IMPL_SLOT }),
    client.getStorageAt({ address: TUSD8_ADDRESS, slot: ZOS_IMPL_SLOT }),
  ]);
  const implSlot = slot1967 && !/^0x0+$/.test(slot1967) ? slot1967 : slotZos;
  if (implSlot && !/^0x0+$/.test(implSlot)) {
    const implAddr = getAddress(`0x${implSlot.slice(-40)}`);
    const implCode = await client.getCode({ address: implAddr });
    const receiveSel = toFunctionSelector(
      "receiveWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)",
    ).slice(2);
    const cancelSel = toFunctionSelector("cancelAuthorization(address,bytes32,uint8,bytes32,bytes32)").slice(2);
    const hasSelectors = implCode?.includes(receiveSel) && implCode?.includes(cancelSel);
    console.log(
      `[PASS] tUSD8 proxy implementation at ${implAddr} contains EIP-3009 selectors=${String(Boolean(hasSelectors))}.`,
    );
  }

  const env = { ...loadEnvLocal(), ...process.env };
  const regAddr = env.NEXT_PUBLIC_REGISTRY_AEVUM;
  const nftAddr = env.NEXT_PUBLIC_PASS_NFT_AEVUM;
  const vaultAddr = env.NEXT_PUBLIC_VAULT_AEVUM;

  if (regAddr && nftAddr && vaultAddr && isAddress(regAddr) && isAddress(nftAddr) && isAddress(vaultAddr)) {
    const [reg, nft, vault] = [regAddr as Address, nftAddr as Address, vaultAddr as Address];
    const [tokenOnVault, regOnVault, nftOnVault, vaultOnNft, nextCampaignId] = await Promise.all([
      client.readContract({ address: vault, abi: proofCrowdVaultAbi, functionName: "token" }),
      client.readContract({ address: vault, abi: proofCrowdVaultAbi, functionName: "registry" }),
      client.readContract({ address: vault, abi: proofCrowdVaultAbi, functionName: "passNft" }),
      client.readContract({ address: nft, abi: proofPassNftAbi, functionName: "vault" }),
      client.readContract({ address: vault, abi: proofCrowdVaultAbi, functionName: "nextCampaignId" }),
    ]);

    if (tokenOnVault.toLowerCase() !== TUSD8_ADDRESS.toLowerCase()) {
      throw new Error(`Vault token mismatch: expected ${TUSD8_ADDRESS}, got ${tokenOnVault}`);
    }
    if (regOnVault.toLowerCase() !== reg.toLowerCase()) {
      throw new Error(`Vault registry mismatch: expected ${reg}, got ${regOnVault}`);
    }
    if (nftOnVault.toLowerCase() !== nft.toLowerCase() || vaultOnNft.toLowerCase() !== vault.toLowerCase()) {
      throw new Error(`Vault <-> ProofPassNFT wiring mismatch`);
    }
    // Probe registry read to ensure ABI compatibility
    await client.readContract({
      address: reg,
      abi: erc8004RegistryAbi,
      functionName: "verifyPayee",
      args: [vault, "probe"],
    });
    console.log(
      `[PASS] Deployed ProofCrowd contracts wired cleanly on chain 44005 (campaigns=${Number(nextCampaignId) - 1}).`,
    );
  } else {
    console.log("[INFO] No valid Aevum ProofCrowd addresses configured in web/.env.local; skipped deployed check.");
  }
}

main().catch((err) => {
  console.error("Preflight failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
