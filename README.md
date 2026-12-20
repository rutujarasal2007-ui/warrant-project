# WarrantChain

A learning/demo DApp for digital warrant approvals and forensic evidence records.

## Features
- Judge creates a warrant with an assigned analyst, expiry, and permitted evidence hashes.
- Judge and prosecutor must both approve before the warrant becomes Active.
- Analyst can record access only for permitted evidence while the warrant is active and unexpired.
- Evidence registration, custody transfers, integrity verification, and examination records.
- Public audit events contain hashes and wallet addresses, not evidence contents or decryption keys.
- Backend encrypts uploaded evidence with AES-256-GCM and checks the deployed contract before releasing a decrypted copy.

## Important limitations
This is an educational prototype, not a legally deployable evidence system. The contract cannot inspect a computer's filesystem. `logFileAccess` records an on-chain declaration; the backend separately enforces access for files it serves. Blockchain timestamps are checked during each access request; a scheduler cannot autonomously execute a contract at expiry. Previously downloaded plaintext cannot be remotely recalled. Production deployment requires independent security review, secure KMS/HSM key custody, identity verification, operational controls, and legal review. Never use real case evidence or real private keys in this demo.

## Requirements
- Node.js 20 LTS or newer (use a supported LTS release)
- VS Code
- MetaMask browser extension
- Sepolia test ETH for Sepolia deployment

## 1. Install dependencies
Open this folder in VS Code. In Terminal > New Terminal, run:

```bash
npm run install:all
```

## 2. Configure environment
Copy `blockchain/.env.example` to `blockchain/.env` and fill in:
- `SEPOLIA_RPC_URL`: Sepolia RPC endpoint from your provider
- `DEPLOYER_PRIVATE_KEY`: test wallet private key only
- `JUDGE_ADDRESS`: wallet address for judge
- `PROSECUTOR_ADDRESS`: wallet address for prosecutor

Do not share `.env`, private keys, or seed phrases. Use a separate test wallet, never your main wallet.

For local testing, no `.env` is needed. Hardhat provides test accounts.

## 3. Compile
```bash
npm run compile
```
Expected: Solidity compilation succeeds and artifacts are created in `blockchain/artifacts`.

## 4. Run local blockchain
Open Terminal 1:
```bash
npm run node
```
Keep it running. It prints funded local test accounts.

## 5. Deploy locally
Open Terminal 2:
```bash
npm run deploy:local
```
The script prints the contract address **and automatically writes it** into `backend/.env` and `frontend/.env` (creating them from the `.env.example` files if they don't exist). Locally it uses Hardhat account #0 as judge, #1 as prosecutor, and prints account #2 as a suggested analyst. Restart the backend and frontend after every deploy.

## 6. Start backend
Open Terminal 3:
```bash
copy backend\.env.example backend\.env
```
`backend/.env` is already created by the deploy step (RPC_URL and CONTRACT_ADDRESS filled in). Check that `ENCRYPTION_KEY` is a 64-hex-character key. A sample key is included only for local demo use; replace it for your own test.

Then:
```bash
npm run backend
```
Backend runs at `http://localhost:4000`.

## 7. Start frontend
Open Terminal 4:
```bash
copy frontend\.env.example frontend\.env
```
The deploy step already set `VITE_CONTRACT_ADDRESS` and `VITE_CHAIN_ID` (31337 for local Hardhat). The app will also offer to add/switch the MetaMask network for you when you click Connect.
Then:
```bash
npm run frontend
```
Open the Vite URL shown (normally `http://localhost:5173`).

In MetaMask, add/connect the local network:
- Network name: Hardhat Local
- RPC URL: `http://127.0.0.1:8545`
- Chain ID: `31337`
- Currency: ETH

Import one of the private keys printed by `npm run node` into MetaMask (local testing only). Assign the matching address as judge/prosecutor when deploying, or use the deployer's address and update role addresses before deployment. For an easy local demo, deploy with judge/prosecutor addresses set to two Hardhat accounts.

## 8. Deploy to Sepolia
Set `blockchain/.env` values. Set `JUDGE_ADDRESS` and `PROSECUTOR_ADDRESS` to the intended MetaMask public addresses. Ensure deployer has Sepolia test ETH.

```bash
npm run compile
npm run deploy:sepolia
```

Copy the new contract address into:
- `frontend/.env` as `VITE_CONTRACT_ADDRESS`
- `backend/.env` as `CONTRACT_ADDRESS`

Set `frontend/.env` `VITE_CHAIN_ID=11155111` and backend `RPC_URL` to your Sepolia RPC URL. Restart backend and frontend.

Connect MetaMask to Sepolia. The connected account must match the configured role for the action:
- Judge: create warrant, approve, revoke, register evidence, transfer custody, audit commitments
- Prosecutor: approve/revoke, register evidence, record examinations, audit commitments
- Analyst: record access/examination

## Main VS Code terminal commands
```bash
npm run install:all
npm run compile
npm run node
npm run deploy:local
npm run backend
npm run frontend
```

## Suggested demo sequence
1. Deploy contract with judge and prosecutor wallet addresses.
2. Connect judge wallet and create a warrant. Enter analyst address, expiry duration in seconds, and one or more SHA-256 hashes (32-byte hex).
3. Connect judge wallet and approve; connect prosecutor wallet and approve.
4. Upload a sample file through the backend API or use the backend upload route from your own API client. The backend returns its SHA-256 hash. Include that hash when creating the warrant. For a simple first demo, hash a file before creating the warrant using SHA-256.
5. Connect analyst wallet, record access for the permitted hash, then request the backend download endpoint.
6. Verify custody and audit events in the dashboard / block explorer.

## File hashing
PowerShell:
```powershell
(Get-FileHash .\sample-evidence.txt -Algorithm SHA256).Hash.ToLower()
```
Prefix with `0x` when entering the hash in the app.

## Troubleshooting
- Download says "Wallet signature verification failed": fixed in this version (message newline mismatch). Make sure you are running the updated frontend.
- Download says "Analyst must first record the file access on-chain": use panel 04 "Record access on-chain" first, with the same warrant ID and file hash.
- After restarting `npm run node` the chain is empty: redeploy (`npm run deploy:local`), restart backend + frontend, and in MetaMask use Settings > Advanced > Clear activity tab data to reset the account nonce.
- "No contract found at VITE_CONTRACT_ADDRESS": the address in `frontend/.env` doesn't match the running chain; redeploy and restart the frontend.
- `npm is not recognized`: install Node.js LTS, restart VS Code, then run `node -v` and `npm -v`.
- MetaMask wrong network: switch to Hardhat Local (31337) or Sepolia (11155111), matching `.env`.
- `could not decode result data` / wrong contract: check contract address and ensure frontend/backend use the address deployed on the currently selected network.
- `insufficient funds`: use local Hardhat accounts or obtain Sepolia test ETH from a faucet.
- Port already in use: stop the other process or change `PORT` in `backend/.env`.
- If you change Solidity code, re-run `npm run compile` and redeploy; update both `.env` contract addresses.

## Security note
The demo encryption key is held by the backend via `ENCRYPTION_KEY`. That is not a production KMS. The backend requires a short-lived wallet signature and only decrypts when the chain reports that the warrant is usable, the signer is the assigned analyst, the evidence hash is permitted, and the analyst has logged access on-chain. The analyst must also have recorded the access transaction. Do not expose the backend publicly without authentication, rate limits, audit hardening, and key-management controls.
