import { ethers } from "ethers";

export const ABI = [
  "function judge() view returns(address)",
  "function prosecutor() view returns(address)",
  "function warrantCount() view returns(uint256)",
  "function evidenceCount() view returns(uint256)",
  "function createWarrant(string,address,uint256,bytes32[]) returns(uint256)",
  "function approveWarrant(uint256)",
  "function revokeWarrant(uint256)",
  "function expireWarrant(uint256)",
  "function getWarrant(uint256) view returns(tuple(uint256 id,string caseRef,address analyst,uint256 createdAt,uint256 expiresAt,uint8 status,bool judgeApproved,bool prosecutorApproved))",
  "function isWarrantUsable(uint256) view returns(bool)",
  "function permittedFiles(uint256,bytes32) view returns(bool)",
  "function accessLogged(uint256,bytes32) view returns(bool)",
  "function logFileAccess(uint256,bytes32)",
  "function registerEvidence(bytes32) returns(uint256)",
  "function getEvidence(uint256) view returns(tuple(uint256 id,bytes32 contentHash,address collector,address currentCustodian,uint256 collectedAt,bool exists))",
  "function transferEvidence(uint256,address,bytes32)",
  "function verifyEvidence(uint256,bytes32) returns(bool)",
  "function recordEvidenceExamination(uint256,bytes32)",
  "function recordAuditCommitment(bytes32)",
  "event WarrantCreated(uint256 indexed warrantId,bytes32 indexed caseRefHash,address indexed analyst,uint256 expiresAt)",
  "event WarrantApproved(uint256 indexed warrantId,address indexed approver,bool judgeApproval,bool prosecutorApproval)",
  "event WarrantRevoked(uint256 indexed warrantId,address indexed by)",
  "event WarrantExpired(uint256 indexed warrantId)",
  "event FileAccessLogged(uint256 indexed warrantId,bytes32 indexed fileHash,address indexed analyst,uint256 timestamp)",
  "event EvidenceRegistered(uint256 indexed evidenceId,bytes32 indexed contentHash,address indexed collector)",
  "event EvidenceTransferred(uint256 indexed evidenceId,address indexed from,address indexed to,bytes32 transferRecordHash)",
  "event EvidenceVerified(uint256 indexed evidenceId,bytes32 indexed observedHash,bool matches)",
  "event EvidenceExamined(uint256 indexed evidenceId,bytes32 indexed examinationRecordHash,address indexed examiner)",
  "event AuditCommitmentRecorded(bytes32 indexed commitment,address indexed recorder)"
];

export const EXPECTED_CHAIN_ID = BigInt(import.meta.env.VITE_CHAIN_ID || "31337");

function chainParams(chainId) {
  if (chainId === 31337n) {
    return {
      chainId: "0x7a69",
      chainName: "Hardhat Local",
      rpcUrls: [import.meta.env.VITE_RPC_URL || "http://127.0.0.1:8545"],
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }
    };
  }
  if (chainId === 11155111n) {
    return {
      chainId: "0xaa36a7",
      chainName: "Sepolia",
      rpcUrls: [import.meta.env.VITE_RPC_URL || "https://rpc.sepolia.org"],
      nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
      blockExplorerUrls: ["https://sepolia.etherscan.io"]
    };
  }
  return null;
}

// Ask MetaMask to switch to the configured chain (adding it first if MetaMask doesn't know it).
export async function ensureNetwork() {
  const hexId = "0x" + EXPECTED_CHAIN_ID.toString(16);
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hexId }] });
  } catch (err) {
    const params = chainParams(EXPECTED_CHAIN_ID);
    // 4902 = chain not added to MetaMask yet
    if ((err?.code === 4902 || err?.data?.originalError?.code === 4902) && params) {
      await window.ethereum.request({ method: "wallet_addEthereumChain", params: [params] });
    } else {
      throw err;
    }
  }
}

export async function connectWallet() {
  if (!window.ethereum) throw new Error("MetaMask is not installed. Install the MetaMask browser extension.");
  const contractAddress = import.meta.env.VITE_CONTRACT_ADDRESS;
  if (!contractAddress || !ethers.isAddress(contractAddress)) {
    throw new Error("Set VITE_CONTRACT_ADDRESS in frontend/.env (run the deploy script, then restart the frontend).");
  }
  let provider = new ethers.BrowserProvider(window.ethereum);
  await provider.send("eth_requestAccounts", []);
  let network = await provider.getNetwork();
  if (network.chainId !== EXPECTED_CHAIN_ID) {
    try { await ensureNetwork(); } catch {
      throw new Error(`Wrong network. Please switch MetaMask to chain ID ${EXPECTED_CHAIN_ID}.`);
    }
    // A fresh provider is required after a network switch.
    provider = new ethers.BrowserProvider(window.ethereum);
    network = await provider.getNetwork();
    if (network.chainId !== EXPECTED_CHAIN_ID) throw new Error(`Wrong network. Please switch MetaMask to chain ID ${EXPECTED_CHAIN_ID}.`);
  }
  const code = await provider.getCode(contractAddress);
  if (!code || code === "0x") {
    throw new Error("No contract found at VITE_CONTRACT_ADDRESS on this network. Redeploy and update frontend/.env (a restarted local node loses its contracts).");
  }
  const signer = await provider.getSigner();
  const address = await signer.getAddress();
  return { provider, signer, address, contract: new ethers.Contract(contractAddress, ABI, signer) };
}
