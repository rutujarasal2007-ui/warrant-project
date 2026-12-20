require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const multer = require("multer");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const app = express();
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
// Allow the Vite dev server on localhost / 127.0.0.1 (any port) plus an optional FRONTEND_ORIGIN (comma-separated).
const extraOrigins = (process.env.FRONTEND_ORIGIN || "").split(",").map(x => x.trim()).filter(Boolean);
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || extraOrigins.includes(origin) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return cb(null, true);
    cb(new Error("Origin not allowed by CORS"));
  },
  exposedHeaders: ["Content-Disposition"]
}));
app.use(express.json({ limit: "1mb" }));

const uploadDir = path.join(__dirname, "uploads");
const dataDir = path.join(__dirname, "data");
const tempDir = path.join(__dirname, "tmp");
fs.mkdirSync(tempDir, { recursive: true });
fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
const indexFile = path.join(dataDir, "evidence-index.json");
if (!fs.existsSync(indexFile)) fs.writeFileSync(indexFile, "[]");

const upload = multer({ dest: tempDir, limits: { fileSize: 20 * 1024 * 1024 } });
const abi = [
  "function isWarrantUsable(uint256) view returns (bool)",
  "function warrants(uint256) view returns (uint256 id,string caseRef,address analyst,uint256 createdAt,uint256 expiresAt,uint8 status,bool judgeApproved,bool prosecutorApproved)",
  "function permittedFiles(uint256,bytes32) view returns (bool)",
  "function accessLogged(uint256,bytes32) view returns (bool)"
];

function getKey() {
  const key = process.env.ENCRYPTION_KEY || "";
  if (!/^[0-9a-fA-F]{64}$/.test(key)) throw new Error("Set ENCRYPTION_KEY to exactly 64 hexadecimal characters in backend/.env");
  return Buffer.from(key, "hex");
}
function readIndex() {
  try { return JSON.parse(fs.readFileSync(indexFile, "utf8")); } catch { return []; }
}
function writeIndex(items) { fs.writeFileSync(indexFile, JSON.stringify(items, null, 2)); }
function hashBuffer(buffer) { return "0x" + crypto.createHash("sha256").update(buffer).digest("hex"); }

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "WarrantChain backend" }));

// List uploaded evidence (metadata only: no keys, no plaintext). Hashes are public on-chain anyway.
app.get("/api/evidence", (_req, res) => {
  res.json(readIndex().map(({ id, originalName, contentHash, uploadedAt }) => ({ id, originalName, contentHash, uploadedAt })).reverse());
});

app.post("/api/evidence/upload", (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "File too large (max 20 MB)" : err.message });
    next();
  });
}, (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Choose a file" });
  try {
    const plain = fs.readFileSync(req.file.path);
    const contentHash = hashBuffer(plain);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", getKey(), iv);
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    const id = crypto.randomUUID();
    const storedName = id + ".enc";
    fs.writeFileSync(path.join(uploadDir, storedName), Buffer.concat([iv, tag, encrypted]));
    const items = readIndex();
    items.push({ id, originalName: path.basename(req.file.originalname), contentHash, storedName, uploadedAt: new Date().toISOString() });
    writeIndex(items);
    fs.unlinkSync(req.file.path);
    res.json({ id, originalName: path.basename(req.file.originalname), contentHash, note: "Encrypted evidence stored. Add this hash to the warrant's permitted file hashes." });
  } catch (e) {
    try { fs.unlinkSync(req.file.path); } catch {}
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/evidence/:id/download", async (req, res) => {
  try {
    const { warrantId, wallet, signature, timestamp } = req.query;
    if (!warrantId || !/^\d+$/.test(String(warrantId)) || !wallet || !ethers.isAddress(wallet) || !signature || !timestamp) return res.status(400).json({ error: "warrantId (number), wallet, signature and timestamp are required" });
    const signedAt = Number(timestamp);
    if (!Number.isFinite(signedAt) || Math.abs(Date.now() - signedAt) > 5 * 60 * 1000) return res.status(401).json({ error: "Signature timestamp expired. Please sign again." });
    const expectedMessage = `WarrantChain evidence download\nEvidence: ${req.params.id}\nWarrant: ${warrantId}\nWallet: ${wallet.toLowerCase()}\nTimestamp: ${signedAt}`;
    let recovered;
    try { recovered = ethers.verifyMessage(expectedMessage, signature); } catch { return res.status(401).json({ error: "Invalid signature" }); }
    if (recovered.toLowerCase() !== wallet.toLowerCase()) return res.status(401).json({ error: "Wallet signature verification failed" });
    if (!process.env.CONTRACT_ADDRESS || !ethers.isAddress(process.env.CONTRACT_ADDRESS)) return res.status(500).json({ error: "Set CONTRACT_ADDRESS in backend/.env" });
    const provider = new ethers.JsonRpcProvider(process.env.RPC_URL || "http://127.0.0.1:8545");
    const contract = new ethers.Contract(process.env.CONTRACT_ADDRESS, abi, provider);
    let w;
    try { w = await contract.warrants(warrantId); }
    catch { return res.status(502).json({ error: "Cannot read the contract. Check RPC_URL and CONTRACT_ADDRESS in backend/.env, and that the chain is running with the contract deployed." }); }
    const usable = await contract.isWarrantUsable(warrantId);
    if (!usable) return res.status(403).json({ error: "Warrant is not active or has expired" });
    if (w.analyst.toLowerCase() !== wallet.toLowerCase()) return res.status(403).json({ error: "Wallet is not the assigned analyst" });
    const item = readIndex().find(x => x.id === req.params.id);
    if (!item) return res.status(404).json({ error: "Evidence not found" });
    const permitted = await contract.permittedFiles(warrantId, item.contentHash);
    const logged = await contract.accessLogged(warrantId, item.contentHash);
    if (!permitted) return res.status(403).json({ error: "This file hash is not permitted by the warrant" });
    if (!logged) return res.status(403).json({ error: "Analyst must first record the file access on-chain" });

    const packed = fs.readFileSync(path.join(uploadDir, item.storedName));
    const iv = packed.subarray(0, 12);
    const tag = packed.subarray(12, 28);
    const encrypted = packed.subarray(28);
    const decipher = crypto.createDecipheriv("aes-256-gcm", getKey(), iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    if (hashBuffer(plain) !== item.contentHash) return res.status(500).json({ error: "Integrity verification failed" });
    res.setHeader("Content-Disposition", `attachment; filename="${item.originalName.replace(/["\\]/g, "_")}"`);
    res.setHeader("Content-Type", "application/octet-stream");
    res.send(plain);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.use((err, _req, res, _next) => res.status(500).json({ error: err.message || "Server error" }));

const port = Number(process.env.PORT || 4000);
app.listen(port, () => console.log(`WarrantChain backend listening on http://localhost:${port}`));
