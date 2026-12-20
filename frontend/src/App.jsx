import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { connectWallet, ABI } from "./contract";

const API = import.meta.env.VITE_BACKEND_URL || "http://localhost:4000";
const statusNames = ["Pending", "Active", "Expired", "Revoked"];
const short = (v) => v ? `${v.slice(0, 6)}…${v.slice(-4)}` : "—";
const date = (v) => new Date(Number(v) * 1000).toLocaleString();

export default function App() {
  const [wallet, setWallet] = useState(null);
  const [role, setRole] = useState("Judge");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [warrants, setWarrants] = useState([]);
  const [evidence, setEvidence] = useState([]);
  const [caseRef, setCaseRef] = useState("DEMO-CASE-001");
  const [analyst, setAnalyst] = useState("");
  const [duration, setDuration] = useState("3600");
  const [hashes, setHashes] = useState("");
  const [warrantId, setWarrantId] = useState("1");
  const [fileHash, setFileHash] = useState("");
  const [uploadInfo, setUploadInfo] = useState(null);
  const [file, setFile] = useState(null);
  const [evidenceId, setEvidenceId] = useState("1");
  const [newCustodian, setNewCustodian] = useState("");
  const [recordHash, setRecordHash] = useState("");
  const [commitment, setCommitment] = useState("");
  const [examHash, setExamHash] = useState("");
  const [files, setFiles] = useState([]);
  const [downloadId, setDownloadId] = useState("");

  const HEX32 = /^0x[0-9a-fA-F]{64}$/;

  async function loadFiles() {
    try {
      const res = await fetch(`${API}/api/evidence`);
      if (!res.ok) return;
      const list = await res.json();
      setFiles(list);
      setDownloadId((cur) => cur || list[0]?.id || "");
    } catch { /* backend may not be running yet */ }
  }

  const [backendOk, setBackendOk] = useState(null);
  useEffect(() => {
    loadFiles();
    fetch(`${API}/api/health`).then(r => setBackendOk(r.ok)).catch(() => setBackendOk(false));
    const onErr = (ev) => setMessage(`Page error: ${ev.message || ev.reason?.message || ev.reason || "unknown"}`);
    window.addEventListener("error", onErr);
    window.addEventListener("unhandledrejection", onErr);
    return () => { window.removeEventListener("error", onErr); window.removeEventListener("unhandledrejection", onErr); };
  }, []);

  async function connectedState(w) {
    const [j, p] = await Promise.all([w.contract.judge(), w.contract.prosecutor()]);
    const a = w.address.toLowerCase();
    setRole(a === j.toLowerCase() ? "Judge" : a === p.toLowerCase() ? "Prosecutor" : "Analyst / Auditor");
  }

  // React to MetaMask account / network changes
  useEffect(() => {
    if (!window.ethereum?.on) return;
    const onAccounts = async (accts) => {
      if (!accts.length) { setWallet(null); setWarrants([]); setEvidence([]); setMessage("Wallet disconnected."); return; }
      try { const w = await connectWallet(); setWallet(w); await connectedState(w); setMessage(`Switched to ${w.address}`); }
      catch (e) { setWallet(null); setMessage(e.message); }
    };
    const onChain = () => window.location.reload();
    window.ethereum.on("accountsChanged", onAccounts);
    window.ethereum.on("chainChanged", onChain);
    return () => {
      window.ethereum.removeListener?.("accountsChanged", onAccounts);
      window.ethereum.removeListener?.("chainChanged", onChain);
    };
  }, []);

  async function refresh(c = wallet?.contract) {
    if (!c) return setMessage("Connect MetaMask first (button at the top right).");
    try {
      const wc = Number(await c.warrantCount());
      const ec = Number(await c.evidenceCount());
      const ws = [];
      for (let i = 1; i <= wc; i++) {
        const w = await c.getWarrant(i);
        ws.push({ id: Number(w.id), caseRef: w.caseRef, analyst: w.analyst, expiresAt: w.expiresAt, status: Number(w.status), judgeApproved: w.judgeApproved, prosecutorApproved: w.prosecutorApproved, usable: await c.isWarrantUsable(i) });
      }
      const es = [];
      for (let i = 1; i <= ec; i++) {
        const e = await c.getEvidence(i);
        es.push({ id: Number(e.id), hash: e.contentHash, collector: e.collector, custodian: e.currentCustodian, collectedAt: e.collectedAt });
      }
      setWarrants(ws.reverse());
      setEvidence(es.reverse());
    } catch (e) { setMessage(e.shortMessage || e.message); }
  }

  useEffect(() => {
    if (wallet) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet]);

  async function act(fn) {
    if (!wallet) return setMessage("Connect MetaMask first (button at the top right).");
    setBusy(true); setMessage("");
    try {
      const tx = await fn();
      setMessage(`Transaction submitted: ${tx.hash}`);
      await tx.wait();
      setMessage(`Confirmed: ${tx.hash}`);
      await refresh();
    } catch (e) {
      if (e.code === 4001 || e.code === "ACTION_REJECTED") setMessage("Transaction rejected in MetaMask.");
      else setMessage(e.reason || e.shortMessage || e.message);
    }
    finally { setBusy(false); }
  }

  async function handleConnect() {
    setBusy(true); setMessage("");
    try {
      const w = await connectWallet();
      await connectedState(w);
      setWallet(w);
      setMessage(`Connected ${w.address}`);
    } catch (e) { setMessage(e.message); }
    finally { setBusy(false); }
  }

  async function createWarrant(e) {
    e.preventDefault();
    if (!wallet) return setMessage("Connect MetaMask first (button at the top right).");
    if (!caseRef.trim()) return setMessage("Enter a case reference.");
    if (!/^\d+$/.test(String(duration)) || Number(duration) < 60) return setMessage("Duration must be a whole number of seconds (at least 60).");
    const list = hashes.split(/[\n, ]+/).map(x => x.trim()).filter(Boolean);
    if (!list.length) return setMessage("Enter at least one permitted file hash (upload a file in panel 03 to get one).");
    if (list.some(x => !/^0x[0-9a-fA-F]{64}$/.test(x))) return setMessage("Each permitted file hash must be 0x followed by 64 hexadecimal characters.");
    if (!ethers.isAddress(analyst)) return setMessage("Enter a valid analyst wallet address.");
    await act(() => wallet.contract.createWarrant(caseRef, analyst, BigInt(duration), list));
  }

  async function uploadEvidence(e) {
    e.preventDefault();
    if (!file) return setMessage("Select a file first.");
    setBusy(true); setMessage("");
    try {
      const fd = new FormData(); fd.append("file", file);
      const res = await fetch(`${API}/api/evidence/upload`, { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      setUploadInfo(data); setFileHash(data.contentHash); setDownloadId(data.id);
      setMessage(`Encrypted upload complete. SHA-256: ${data.contentHash}`);
      loadFiles();
    } catch (e) { setMessage(e.message === "Failed to fetch" ? `Cannot reach backend at ${API}. Is it running (npm run backend)?` : e.message); }
    finally { setBusy(false); }
  }

  async function downloadEvidence(id) {
    if (!wallet) return setMessage("Connect the analyst wallet first.");
    if (!id) return setMessage("Choose an uploaded evidence file first.");
    setBusy(true); setMessage("");
    try {
      const timestamp = Date.now();
      // Must match the backend's expectedMessage exactly (real newlines).
      const msg = `WarrantChain evidence download\nEvidence: ${id}\nWarrant: ${warrantId}\nWallet: ${wallet.address.toLowerCase()}\nTimestamp: ${timestamp}`;
      const signature = await wallet.signer.signMessage(msg);
      const url = `${API}/api/evidence/${encodeURIComponent(id)}/download?warrantId=${encodeURIComponent(warrantId)}&wallet=${encodeURIComponent(wallet.address)}&timestamp=${timestamp}&signature=${encodeURIComponent(signature)}`;
      const response = await fetch(url);
      if (!response.ok) {
        let d = {}; try { d = await response.json(); } catch { /* non-JSON error */ }
        throw new Error(d.error || `Download denied (${response.status})`);
      }
      const dispo = response.headers.get("Content-Disposition") || "";
      const name = /filename="([^"]+)"/.exec(dispo)?.[1] || "decrypted-evidence";
      const blob = await response.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      setMessage("Authorized file downloaded. Keep it secure; downloaded plaintext cannot be remotely revoked.");
    } catch (e) {
      if ((e.code === 4001 || e.code === "ACTION_REJECTED")) setMessage("Signature request rejected in MetaMask.");
      else setMessage(e.message === "Failed to fetch" ? `Cannot reach backend at ${API}. Is it running (npm run backend)?` : (e.shortMessage || e.message));
    } finally { setBusy(false); }
  }

  async function registerUploadedEvidence() {
    if (!wallet) return setMessage("Connect a judge or prosecutor wallet first.");
    if (!uploadInfo) return setMessage("Upload a file first.");
    if (!HEX32.test(uploadInfo.contentHash)) return setMessage("Invalid content hash.");
    await act(() => wallet.contract.registerEvidence(uploadInfo.contentHash));
  }

  async function copyHash() {
    try { await navigator.clipboard.writeText(uploadInfo.contentHash); setMessage("Hash copied to clipboard."); }
    catch { setMessage("Copy failed. Select the hash text and copy it manually."); }
  }

  function requireWallet() { if (!wallet) { setMessage("Connect MetaMask first."); return false; } return true; }

  async function transferCustody() {
    if (!requireWallet()) return;
    if (!ethers.isAddress(newCustodian)) return setMessage("Enter a valid new custodian wallet address.");
    if (!HEX32.test(recordHash)) return setMessage("Transfer record hash must be 0x followed by 64 hex characters.");
    await act(() => wallet.contract.transferEvidence(evidenceId, newCustodian, recordHash));
  }

  async function verifyEvidence() {
    if (!requireWallet()) return;
    if (!HEX32.test(fileHash)) return setMessage("Enter a valid file hash (0x + 64 hex) in the 'Permitted file hash' field first.");
    try {
      const matches = await wallet.contract.verifyEvidence.staticCall(evidenceId, fileHash);
      await act(() => wallet.contract.verifyEvidence(evidenceId, fileHash));
      setMessage((m) => `${m} · Result: hash ${matches ? "MATCHES" : "does NOT match"} evidence #${evidenceId}`);
    } catch (e) { setMessage(e.shortMessage || e.reason || e.message); }
  }

  async function recordExamination() {
    if (!requireWallet()) return;
    if (!HEX32.test(examHash)) return setMessage("Examination record hash must be 0x followed by 64 hex characters.");
    await act(() => wallet.contract.recordEvidenceExamination(evidenceId, examHash));
  }

  async function recordCommitment() {
    if (!requireWallet()) return;
    if (!HEX32.test(commitment)) return setMessage("Audit commitment must be 0x followed by 64 hex characters.");
    await act(() => wallet.contract.recordAuditCommitment(commitment));
  }

  async function logAccess() {
    if (!requireWallet()) return;
    if (!HEX32.test(fileHash)) return setMessage("Enter a valid permitted file hash (0x + 64 hex).");
    await act(() => wallet.contract.logFileAccess(warrantId, fileHash));
  }

  function randomHash() {
    const b = crypto.getRandomValues(new Uint8Array(32));
    return "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  }

  const canConnect = !wallet;
  return <div className="shell">
    <header className="topbar">
      <div className="brand"><div className="brandmark">W</div><div><b>WarrantChain</b><small>Digital warrant & forensic evidence ledger</small></div></div>
      <div className="walletArea">
        {wallet ? <><span className="network">Connected · {role}</span><span className="address">{short(wallet.address)}</span><button className="secondary" onClick={() => { setWallet(null); setWarrants([]); setEvidence([]); }}>Disconnect</button></> : <button onClick={handleConnect} disabled={busy}>Connect MetaMask</button>}
      </div>
    </header>

    <main>
      <section className="hero">
        <div><div className="eyebrow">ETHEREUM SMART CONTRACT PROJECT</div><h1>Evidence access,<br/><span>under judicial control.</span></h1><p>Dual-authorized digital warrants, tamper-evident custody records, and privacy-conscious audit commitments.</p></div>
        <div className="heroCard"><div className="shield">◇</div><b>Two-party approval</b><p>Judge + Prosecutor</p><div className="line"></div><b>Expiry enforcement</b><p>Checked on every access</p></div>
      </section>

      {!window.ethereum && <div className="notice warn"><span>MetaMask not detected. Open this page in a browser with the MetaMask extension installed (use http://localhost:5173, not a preview pane).</span></div>}
      {!import.meta.env.VITE_CONTRACT_ADDRESS && <div className="notice warn"><span>VITE_CONTRACT_ADDRESS is not set. Run npm run deploy:local, then restart the frontend (npm run frontend).</span></div>}
      {message && <div className="notice toast"><span>{message}</span><button onClick={() => setMessage("")}>×</button></div>}

      <div className="statusBar">
        <span className={window.ethereum ? "ok" : "bad"}>MetaMask: {window.ethereum ? "detected" : "NOT detected"}</span>
        <span className={wallet ? "ok" : "bad"}>Wallet: {wallet ? short(wallet.address) : "not connected - click Connect MetaMask"}</span>
        <span className={import.meta.env.VITE_CONTRACT_ADDRESS ? "ok" : "bad"}>Contract: {import.meta.env.VITE_CONTRACT_ADDRESS ? short(import.meta.env.VITE_CONTRACT_ADDRESS) : "not set"}</span>
        <span className={backendOk ? "ok" : "bad"}>Backend: {backendOk === null ? "checking" : backendOk ? "online" : `offline (${API})`}</span>
      </div>

      <section className="stats">
        <div className="stat"><small>WARRANTS</small><strong>{warrants.length}</strong><span>On-chain records</span></div>
        <div className="stat"><small>ACTIVE & USABLE</small><strong>{warrants.filter(w => w.usable).length}</strong><span>Current permissions</span></div>
        <div className="stat"><small>EVIDENCE ITEMS</small><strong>{evidence.length}</strong><span>Custody records</span></div>
        <div className="stat"><small>NETWORK</small><strong>{Number(import.meta.env.VITE_CHAIN_ID || 31337) === 11155111 ? "Sepolia" : "Local"}</strong><span>Configured test chain</span></div>
      </section>

      <div className="sectionHead"><div><div className="eyebrow">CONTROL CENTER</div><h2>Warrant operations</h2></div><button className="secondary" onClick={() => refresh()} disabled={false}>Refresh data ↻</button></div>
      <section className="grid two">
        <div className="panel">
          <div className="panelTitle"><span className="number">01</span><div><h3>Create a warrant</h3><p>Judge only · Define analyst and permitted file hashes</p></div></div>
          <form onSubmit={createWarrant} className="form" noValidate>
            <label>Case reference (non-sensitive)<input value={caseRef} onChange={e => setCaseRef(e.target.value)} required /></label>
            <label>Assigned analyst wallet<input value={analyst} onChange={e => setAnalyst(e.target.value)} placeholder="0x..." required /></label>
            <label>Duration in seconds<input type="number" min="60" max="31536000" value={duration} onChange={e => setDuration(e.target.value)} required /></label>
            <label>Permitted SHA-256 file hashes<textarea value={hashes} onChange={e => setHashes(e.target.value)} placeholder="0x + 64 hexadecimal characters; one per line" rows="3" required /></label>
            <button disabled={busy}>Create warrant in MetaMask</button>
          </form>
        </div>

        <div className="panel">
          <div className="panelTitle"><span className="number">02</span><div><h3>Approve or revoke</h3><p>Judge and prosecutor can approve; either can revoke</p></div></div>
          <div className="form">
            <label>Warrant ID<input type="number" min="1" value={warrantId} onChange={e => setWarrantId(e.target.value)} /></label>
            <div className="buttonRow">
              <button disabled={busy} onClick={() => act(() => wallet.contract.approveWarrant(warrantId))}>Approve warrant</button>
              <button className="danger" disabled={busy} onClick={() => act(() => wallet.contract.revokeWarrant(warrantId))}>Revoke</button>
              <button className="secondary" disabled={busy} onClick={() => act(() => wallet.contract.expireWarrant(warrantId))}>Mark expired</button>
            </div>
            <p className="hint">A warrant becomes Active only after both distinct approver wallets have approved it.</p>
          </div>
        </div>
      </section>

      <div className="sectionHead"><div><div className="eyebrow">FORENSIC RECORDS</div><h2>Evidence & access</h2></div></div>
      <section className="grid two">
        <div className="panel">
          <div className="panelTitle"><span className="number">03</span><div><h3>Encrypted evidence upload</h3><p>Backend encrypts the file and returns its SHA-256 hash</p></div></div>
          <form className="form" onSubmit={uploadEvidence}>
            <label>Choose evidence file<input type="file" onChange={e => setFile(e.target.files?.[0] || null)} /></label>
            <button disabled={busy}>Encrypt & upload file</button>
          </form>
          {uploadInfo && <div className="result"><small>FILE HASH · COPY INTO WARRANT</small><code>{uploadInfo.contentHash}</code><button className="secondary" onClick={copyHash}>Copy hash</button><button className="secondary" onClick={registerUploadedEvidence} disabled={busy}>Register custody record on-chain</button></div>}
        </div>
        <div className="panel">
          <div className="panelTitle"><span className="number">04</span><div><h3>Record analyst access</h3><p>Analyst must be assigned and warrant must be active</p></div></div>
          <div className="form">
            <label>Warrant ID<input type="number" min="1" value={warrantId} onChange={e => setWarrantId(e.target.value)} /></label>
            <label>Permitted file hash<input value={fileHash} onChange={e => setFileHash(e.target.value)} placeholder="0x..." /></label>
            <button disabled={busy} onClick={logAccess}>Record access on-chain</button>
            <label>Uploaded evidence file to download
              <select value={downloadId} onChange={e => setDownloadId(e.target.value)} onFocus={loadFiles}>
                {!files.length && <option value="">No uploads found (is the backend running?)</option>}
                {files.map(f => <option key={f.id} value={f.id}>{f.originalName} · {short(f.contentHash)}</option>)}
              </select>
            </label>
            <div className="buttonRow">
              <button className="secondary" disabled={busy || !downloadId} onClick={() => downloadEvidence(downloadId)}>Download evidence (after access)</button>
              <button className="secondary" disabled={!downloadId} onClick={() => { const f = files.find(x => x.id === downloadId); if (f) setFileHash(f.contentHash); }}>Use its hash</button>
            </div>
            <p className="hint">Backend checks active status, assigned wallet, permitted hash, and the on-chain access record before decrypting.</p>
          </div>
        </div>
      </section>

      <section className="grid two">
        <div className="panel">
          <div className="panelTitle"><span className="number">05</span><div><h3>Chain of custody</h3><p>Register evidence and transfer its recorded custodian</p></div></div>
          <div className="form">
            <label>Evidence ID<input type="number" min="1" value={evidenceId} onChange={e => setEvidenceId(e.target.value)} /></label>
            <label>New custodian wallet<input value={newCustodian} onChange={e => setNewCustodian(e.target.value)} placeholder="0x..." /></label>
            <label>Transfer record hash (bytes32)<input value={recordHash} onChange={e => setRecordHash(e.target.value)} placeholder="0x + 64 hex characters" /></label>
            <div className="buttonRow">
              <button type="button" className="secondary" onClick={() => setRecordHash(randomHash())}>Generate record hash</button>
              <button disabled={busy} onClick={transferCustody}>Transfer custody</button>
            </div>
            <label>Examination record hash (bytes32)<input value={examHash} onChange={e => setExamHash(e.target.value)} placeholder="0x + 64 hex characters" /></label>
            <div className="buttonRow">
              <button type="button" className="secondary" onClick={() => setExamHash(randomHash())}>Generate record hash</button>
              <button disabled={busy} onClick={recordExamination}>Record examination</button>
            </div>
            <button className="secondary" disabled={busy} onClick={verifyEvidence}>Verify against entered file hash</button>
            <p className="hint">Only the current custodian or judge can transfer custody; custodian, judge or prosecutor can record examinations. Hash verification emits a public event.</p>
          </div>
        </div>
        <div className="panel">
          <div className="panelTitle"><span className="number">06</span><div><h3>Privacy audit commitment</h3><p>Store a commitment, not confidential case material</p></div></div>
          <div className="form">
            <label>Audit commitment (bytes32)<input value={commitment} onChange={e => setCommitment(e.target.value)} placeholder="0x + 64 hex characters" /></label>
            <div className="buttonRow">
              <button type="button" className="secondary" onClick={() => setCommitment(randomHash())}>Generate</button>
              <button disabled={busy} onClick={recordCommitment}>Record commitment</button>
            </div>
            <p className="hint">Only approver wallets can write commitments. Keep names, reports, file contents and keys off-chain.</p>
          </div>
        </div>
      </section>

      <div className="sectionHead"><div><div className="eyebrow">LIVE LEDGER</div><h2>Warrants & evidence records</h2></div></div>
      <section className="grid two">
        <div className="panel tablePanel"><h3>Warrants</h3>
          {warrants.length ? <div className="tableWrap"><table><thead><tr><th>ID / CASE</th><th>ANALYST</th><th>STATUS</th><th>APPROVAL</th><th>EXPIRES</th></tr></thead><tbody>{warrants.map(w => <tr key={w.id}><td>#{w.id}<small>{w.caseRef}</small></td><td>{short(w.analyst)}</td><td><span className={`pill ${w.usable ? "green" : ""}`}>{w.usable ? "Active" : statusNames[w.status]}</span></td><td>{w.judgeApproved ? "J" : "—"} / {w.prosecutorApproved ? "P" : "—"}</td><td>{date(w.expiresAt)}</td></tr>)}</tbody></table></div> : <p className="empty">Connect your wallet and refresh to load warrants.</p>}
        </div>
        <div className="panel tablePanel"><h3>Evidence custody</h3>
          {evidence.length ? <div className="tableWrap"><table><thead><tr><th>ID</th><th>CONTENT HASH</th><th>CUSTODIAN</th></tr></thead><tbody>{evidence.map(e => <tr key={e.id}><td>#{e.id}</td><td><code>{short(e.hash)}</code></td><td>{short(e.custodian)}</td></tr>)}</tbody></table></div> : <p className="empty">No evidence custody records yet.</p>}
        </div>
      </section>

      <footer><b>WarrantChain</b><span>Educational prototype · Never use real case evidence or production credentials</span></footer>
    </main>
  </div>;
}
