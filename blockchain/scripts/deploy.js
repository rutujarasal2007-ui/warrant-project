const hre = require("hardhat");
const fs = require("fs");
const path = require("path");
require("dotenv").config();

const PLACEHOLDERS = new Set([
  "0x0000000000000000000000000000000000000001",
  "0x0000000000000000000000000000000000000002"
]);
const usable = (a) => a && hre.ethers.isAddress(a) && !PLACEHOLDERS.has(a.toLowerCase());

// Set KEY=value in an env file (creating it from .env.example if missing).
function upsertEnv(file, updates) {
  const example = file + ".example";
  let text = "";
  if (fs.existsSync(file)) text = fs.readFileSync(file, "utf8");
  else if (fs.existsSync(example)) text = fs.readFileSync(example, "utf8");
  for (const [key, value] of Object.entries(updates)) {
    const re = new RegExp(`^${key}=.*$`, "m");
    text = re.test(text) ? text.replace(re, `${key}=${value}`) : text.replace(/\s*$/, "\n") + `${key}=${value}\n`;
  }
  fs.writeFileSync(file, text);
}

async function main() {
  const signers = await hre.ethers.getSigners();
  const deployer = signers[0];
  const isLocal = ["localhost", "hardhat"].includes(hre.network.name);

  const judge = usable(process.env.JUDGE_ADDRESS) ? process.env.JUDGE_ADDRESS : deployer.address;
  let prosecutor = usable(process.env.PROSECUTOR_ADDRESS) ? process.env.PROSECUTOR_ADDRESS : undefined;
  if (!prosecutor) {
    if (isLocal && signers[1]) prosecutor = signers[1].address;
    else throw new Error("Set PROSECUTOR_ADDRESS (a real wallet address) in blockchain/.env");
  }

  const Factory = await hre.ethers.getContractFactory("WarrantChain");
  const contract = await Factory.deploy(judge, prosecutor);
  await contract.waitForDeployment();
  const address = await contract.getAddress();

  console.log("WarrantChain deployed");
  console.log("Network:", hre.network.name);
  console.log("Deployer:", deployer.address);
  console.log("Judge:", judge);
  console.log("Prosecutor:", prosecutor);
  if (isLocal && signers[2]) console.log("Suggested analyst (Hardhat account #2):", signers[2].address);
  console.log("Contract address:", address);

  // Auto-wire the backend and frontend so no manual copy/paste is needed.
  if (hre.network.name !== "hardhat") {
    const root = path.join(__dirname, "..", "..");
    const chainId = Number((await hre.ethers.provider.getNetwork()).chainId);
    try {
      upsertEnv(path.join(root, "backend", ".env"), { CONTRACT_ADDRESS: address, ...(isLocal ? { RPC_URL: "http://127.0.0.1:8545" } : {}) });
      upsertEnv(path.join(root, "frontend", ".env"), { VITE_CONTRACT_ADDRESS: address, VITE_CHAIN_ID: String(chainId) });
      console.log("Updated backend/.env and frontend/.env with the new contract address. Restart the backend and frontend.");
      if (!isLocal) console.log("Note: also set RPC_URL in backend/.env to your Sepolia RPC URL.");
    } catch (e) {
      console.log("Could not update .env files automatically:", e.message, "\nCopy the contract address into frontend/.env and backend/.env manually.");
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
