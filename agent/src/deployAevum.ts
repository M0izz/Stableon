import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { createPublicClient, createWalletClient, formatEther, http, isHex, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { aevumTestnet, TUSD8_ADDRESS, addressUrl, txUrl } from "@aevum-kit/aevum";

const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function loadArtifact(contractName: string) {
  const path = join(ROOT_DIR, "contracts", "out", `${contractName}.sol`, `${contractName}.json`);
  const json = JSON.parse(readFileSync(path, "utf8")) as {
    abi: readonly unknown[];
    bytecode: { object: Hex };
  };
  return {
    abi: json.abi,
    bytecode: json.bytecode.object,
  };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const rpcUrl = process.env.AEVUM_RPC_URL?.trim() || aevumTestnet.rpcUrls.default.http[0];

  if (args.has("--create-wallet")) {
    const pk = generatePrivateKey();
    const account = privateKeyToAccount(pk);
    console.log("Generated fresh TEST wallet (use ONLY for Aevum testnet):");
    console.log(`  Address:     ${account.address}`);
    console.log(`  Private Key: ${pk}`);
    console.log(`\nNext: Claim 1 tQDAY + 5 tUSD8 via Discord (/faucet ${account.address}) or https://faucet.qday.info`);
    return;
  }

  const registryArt = loadArtifact("ERC8004Registry");
  const passNftArt = loadArtifact("ProofPassNFT");
  const vaultArt = loadArtifact("ProofCrowdVault");

  const publicClient = createPublicClient({
    chain: aevumTestnet,
    transport: http(rpcUrl, { timeout: 30_000 }),
  });

  const [chainId, blockNumber, gasPrice, tusd8Code] = await Promise.all([
    publicClient.getChainId(),
    publicClient.getBlockNumber(),
    publicClient.getGasPrice(),
    publicClient.getCode({ address: TUSD8_ADDRESS }),
  ]);

  console.log(`Connected to ${rpcUrl} (chainId=${chainId}, block=${blockNumber}, gasPrice=${gasPrice} wei)`);
  if (chainId !== 44005) {
    throw new Error(`Expected Aevum testnet chainId 44005, got ${chainId}`);
  }
  if (!tusd8Code || tusd8Code === "0x") {
    throw new Error(`tUSD8 not found at ${TUSD8_ADDRESS}`);
  }
  console.log(`Verified tUSD8 contract on-chain at ${TUSD8_ADDRESS}`);

  if (args.has("--dry-run")) {
    console.log("Dry-run checks passed. All 3 contract artifacts loaded and Aevum RPC is reachable.");
    return;
  }

  let pk = process.env.DEPLOYER_PRIVATE_KEY?.trim();
  if (!pk) {
    const rl = readline.createInterface({ input, output });
    pk = (await rl.question("Paste TEST deployer private key (0x...): ")).trim();
    rl.close();
  }
  if (!pk.startsWith("0x")) pk = `0x${pk}`;
  if (!isHex(pk) || pk.length !== 66) {
    throw new Error("Invalid 32-byte private key hex.");
  }

  const account = privateKeyToAccount(pk);
  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`Deployer: ${account.address} (balance: ${formatEther(balance)} tQDAY)`);
  if (balance < 15_000_000_000_000_000n) {
    throw new Error(
      `Insufficient tQDAY balance (${formatEther(balance)} tQDAY) on ${account.address}. Need at least ~0.015 tQDAY to deploy all 3 contracts. Claim 1 tQDAY + 5 tUSD8 via Discord (/faucet ${account.address}).`,
    );
  }

  const walletClient = createWalletClient({
    account,
    chain: aevumTestnet,
    transport: http(rpcUrl, { timeout: 30_000 }),
  });

  console.log("\n1/5 Deploying ERC8004Registry...");
  const regHash = await walletClient.deployContract({
    abi: registryArt.abi,
    bytecode: registryArt.bytecode,
    type: "legacy",
  });
  const regReceipt = await publicClient.waitForTransactionReceipt({ hash: regHash });
  const registryAddress = regReceipt.contractAddress as Address;
  console.log(`  ERC8004Registry: ${registryAddress} (${txUrl(regHash)})`);

  console.log("2/5 Deploying ProofPassNFT...");
  const nftHash = await walletClient.deployContract({
    abi: passNftArt.abi,
    bytecode: passNftArt.bytecode,
    type: "legacy",
  });
  const nftReceipt = await publicClient.waitForTransactionReceipt({ hash: nftHash });
  const passNftAddress = nftReceipt.contractAddress as Address;
  console.log(`  ProofPassNFT:    ${passNftAddress} (${txUrl(nftHash)})`);

  console.log("3/5 Deploying ProofCrowdVault...");
  const vaultHash = await walletClient.deployContract({
    abi: vaultArt.abi,
    bytecode: vaultArt.bytecode,
    args: [TUSD8_ADDRESS, registryAddress, passNftAddress],
    type: "legacy",
  });
  const vaultReceipt = await publicClient.waitForTransactionReceipt({ hash: vaultHash });
  const vaultAddress = vaultReceipt.contractAddress as Address;
  console.log(`  ProofCrowdVault: ${vaultAddress} (${txUrl(vaultHash)})`);

  console.log("4/5 Wiring ProofPassNFT.setVault...");
  const setVaultHash = await walletClient.writeContract({
    address: passNftAddress,
    abi: passNftArt.abi,
    functionName: "setVault",
    args: [vaultAddress],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: setVaultHash });

  console.log("5/5 Wiring ERC8004Registry.setAuthorizedVault...");
  const setAuthHash = await walletClient.writeContract({
    address: registryAddress,
    abi: registryArt.abi,
    functionName: "setAuthorizedVault",
    args: [vaultAddress, true],
    type: "legacy",
  });
  await publicClient.waitForTransactionReceipt({ hash: setAuthHash });

  console.log("\nDeployment complete on QDay Aevum Testnet (44005)!");
  console.log(`Deploy block: ${regReceipt.blockNumber}`);
  console.log("\nCopy these into web/.env.local:");
  console.log(`NEXT_PUBLIC_NETWORKS=aevum`);
  console.log(`NEXT_PUBLIC_REGISTRY_AEVUM=${registryAddress}`);
  console.log(`NEXT_PUBLIC_PASS_NFT_AEVUM=${passNftAddress}`);
  console.log(`NEXT_PUBLIC_VAULT_AEVUM=${vaultAddress}`);
  console.log(`NEXT_PUBLIC_DEPLOY_BLOCK_AEVUM=${regReceipt.blockNumber}`);
  console.log("\nExplorer links:");
  console.log(`  Registry:  ${addressUrl(registryAddress)}`);
  console.log(`  ProofPass: ${addressUrl(passNftAddress)}`);
  console.log(`  Vault:     ${addressUrl(vaultAddress)}`);
}

main().catch((err) => {
  console.error("Deploy failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
