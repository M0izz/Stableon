#!/usr/bin/env node
// Pure-JS Solidity compiler (solc 0.8.24, evmVersion: "shanghai") writing Foundry-compatible
// artifacts to contracts/out/ and refreshing packages/aevum/src/proofCrowd.ts.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const solc = require("solc");

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CONTRACTS_DIR = join(ROOT, "contracts");
const OUT_DIR = join(CONTRACTS_DIR, "out");

const ENTRYPOINTS = [
  "src/ERC8004Registry.sol",
  "src/ProofPassNFT.sol",
  "src/ProofCrowdVault.sol",
  "src/mocks/MockUSD8.sol",
];

function findImport(importPath) {
  let resolved;
  if (importPath.startsWith("@openzeppelin/contracts/")) {
    resolved = join(
      CONTRACTS_DIR,
      "lib",
      "openzeppelin-contracts",
      "contracts",
      importPath.slice("@openzeppelin/contracts/".length),
    );
  } else if (importPath.startsWith("forge-std/")) {
    resolved = join(CONTRACTS_DIR, "lib", "forge-std", "src", importPath.slice("forge-std/".length));
  } else {
    resolved = join(CONTRACTS_DIR, "src", importPath.replace(/^\.\//, ""));
  }
  if (!existsSync(resolved)) {
    return { error: `File not found: ${resolved}` };
  }
  return { contents: readFileSync(resolved, "utf8") };
}

const sources = {};
for (const entry of ENTRYPOINTS) {
  sources[entry] = { content: readFileSync(join(CONTRACTS_DIR, entry), "utf8") };
}

const input = {
  language: "Solidity",
  sources,
  settings: {
    evmVersion: "shanghai",
    optimizer: { enabled: true, runs: 200 },
    outputSelection: {
      "*": {
        "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object", "metadata"],
      },
    },
  },
};

const output = JSON.parse(solc.compile(JSON.stringify(input), { import: findImport }));

const errors = (output.errors ?? []).filter((e) => e.severity === "error");
for (const warn of (output.errors ?? []).filter((e) => e.severity !== "error")) {
  console.warn(warn.formattedMessage);
}
if (errors.length > 0) {
  for (const err of errors) console.error(err.formattedMessage);
  process.exit(1);
}

const exportedAbis = {};
for (const [sourceFile, contracts] of Object.entries(output.contracts ?? {})) {
  const fileBase = sourceFile.split("/").pop();
  const dir = join(OUT_DIR, fileBase);
  mkdirSync(dir, { recursive: true });
  for (const [contractName, data] of Object.entries(contracts)) {
    const artifact = {
      abi: data.abi,
      bytecode: { object: `0x${data.evm.bytecode.object}` },
      deployedBytecode: { object: `0x${data.evm.deployedBytecode.object}` },
      metadata: data.metadata ? JSON.parse(data.metadata) : { settings: { compilationTarget: { [sourceFile]: contractName } } },
    };
    writeFileSync(join(dir, `${contractName}.json`), JSON.stringify(artifact, null, 2));
    if (["ERC8004Registry", "ProofPassNFT", "ProofCrowdVault"].includes(contractName)) {
      exportedAbis[contractName] = data.abi;
    }
  }
}

const proofCrowdTs = [
  `export const erc8004RegistryAbi = ${JSON.stringify(exportedAbis.ERC8004Registry, null, 2)} as const;`,
  "",
  `export const proofPassNftAbi = ${JSON.stringify(exportedAbis.ProofPassNFT, null, 2)} as const;`,
  "",
  `export const proofCrowdVaultAbi = ${JSON.stringify(exportedAbis.ProofCrowdVault, null, 2)} as const;`,
  "",
].join("\n");

writeFileSync(join(ROOT, "packages", "aevum", "src", "proofCrowd.ts"), proofCrowdTs);
console.log("Compiled contracts (Shanghai EVM, solc 0.8.24) and updated packages/aevum/src/proofCrowd.ts.");
