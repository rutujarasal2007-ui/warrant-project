const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("WarrantChain", function () {
  async function setup() {
    const [judge, prosecutor, analyst, other] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("WarrantChain");
    const contract = await Factory.deploy(judge.address, prosecutor.address);
    await contract.waitForDeployment();
    return { contract, judge, prosecutor, analyst, other };
  }

  it("requires both approvals before activation and permits analyst access", async function () {
    const { contract, judge, prosecutor, analyst } = await setup();
    const hash = ethers.keccak256(ethers.toUtf8Bytes("evidence-A"));
    await contract.connect(judge).createWarrant("CASE-DEMO-001", analyst.address, 3600, [hash]);
    await contract.connect(judge).approveWarrant(1);
    expect(await contract.isWarrantUsable(1)).to.equal(false);
    await contract.connect(prosecutor).approveWarrant(1);
    expect(await contract.isWarrantUsable(1)).to.equal(true);
    await expect(contract.connect(analyst).logFileAccess(1, hash)).to.emit(contract, "FileAccessLogged");
  });

  it("rejects an unapproved analyst", async function () {
    const { contract, judge, prosecutor, analyst, other } = await setup();
    const hash = ethers.keccak256(ethers.toUtf8Bytes("evidence-B"));
    await contract.connect(judge).createWarrant("CASE-DEMO-002", analyst.address, 3600, [hash]);
    await contract.connect(judge).approveWarrant(1);
    await contract.connect(prosecutor).approveWarrant(1);
    await expect(contract.connect(other).logFileAccess(1, hash)).to.be.revertedWith("Not assigned analyst");
  });

  async function activeWarrant() {
    const ctx = await setup();
    const hash = ethers.keccak256(ethers.toUtf8Bytes("evidence-C"));
    await ctx.contract.connect(ctx.judge).createWarrant("CASE-DEMO-003", ctx.analyst.address, 3600, [hash]);
    await ctx.contract.connect(ctx.judge).approveWarrant(1);
    await ctx.contract.connect(ctx.prosecutor).approveWarrant(1);
    return { ...ctx, hash };
  }

  it("only the judge can create warrants and only approvers can approve", async function () {
    const { contract, prosecutor, analyst, other } = await setup();
    const hash = ethers.keccak256(ethers.toUtf8Bytes("x"));
    await expect(contract.connect(prosecutor).createWarrant("C", analyst.address, 60, [hash])).to.be.revertedWith("Only judge");
    await expect(contract.connect(other).approveWarrant(1)).to.be.revertedWith("Only approver");
  });

  it("blocks access to files that are not permitted", async function () {
    const { contract, analyst } = await activeWarrant();
    const bad = ethers.keccak256(ethers.toUtf8Bytes("not-listed"));
    await expect(contract.connect(analyst).logFileAccess(1, bad)).to.be.revertedWith("File not permitted");
  });

  it("revoked warrants cannot be used", async function () {
    const { contract, judge, analyst, hash } = await activeWarrant();
    await contract.connect(judge).revokeWarrant(1);
    expect(await contract.isWarrantUsable(1)).to.equal(false);
    await expect(contract.connect(analyst).logFileAccess(1, hash)).to.be.revertedWith("Warrant not active or expired");
  });

  it("warrants stop being usable after expiry and can be marked expired", async function () {
    const { contract, analyst, hash } = await activeWarrant();
    await expect(contract.expireWarrant(1)).to.be.revertedWith("Not expired yet");
    await time.increase(3601);
    expect(await contract.isWarrantUsable(1)).to.equal(false);
    await expect(contract.connect(analyst).logFileAccess(1, hash)).to.be.revertedWith("Warrant not active or expired");
    await expect(contract.expireWarrant(1)).to.emit(contract, "WarrantExpired");
    expect((await contract.getWarrant(1)).status).to.equal(2n);
  });

  it("registers, transfers, verifies and examines evidence", async function () {
    const { contract, judge, prosecutor, analyst, other } = await setup();
    const h = ethers.keccak256(ethers.toUtf8Bytes("file-1"));
    await expect(contract.connect(other).registerEvidence(h)).to.be.revertedWith("Only approver");
    await contract.connect(judge).registerEvidence(h);
    expect((await contract.getEvidence(1)).contentHash).to.equal(h);

    const rec = ethers.keccak256(ethers.toUtf8Bytes("transfer-1"));
    await expect(contract.connect(other).transferEvidence(1, analyst.address, rec)).to.be.revertedWith("Not custodian");
    await expect(contract.connect(judge).transferEvidence(1, analyst.address, rec)).to.emit(contract, "EvidenceTransferred");
    expect((await contract.getEvidence(1)).currentCustodian).to.equal(analyst.address);

    await expect(contract.connect(other).verifyEvidence(1, h)).to.emit(contract, "EvidenceVerified").withArgs(1, h, true);
    const wrong = ethers.keccak256(ethers.toUtf8Bytes("tampered"));
    await expect(contract.connect(other).verifyEvidence(1, wrong)).to.emit(contract, "EvidenceVerified").withArgs(1, wrong, false);

    await expect(contract.connect(analyst).recordEvidenceExamination(1, rec)).to.emit(contract, "EvidenceExamined");
    await expect(contract.connect(other).recordEvidenceExamination(1, rec)).to.be.revertedWith("Not authorized");
    await expect(contract.connect(prosecutor).recordAuditCommitment(rec)).to.emit(contract, "AuditCommitmentRecorded");
  });
});
