// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract WarrantChain {
    address public judge;
    address public prosecutor;
    uint256 public warrantCount;
    uint256 public evidenceCount;

    enum Status { Pending, Active, Expired, Revoked }

    struct Warrant {
        uint256 id;
        string caseRef; // Use a non-sensitive reference, not a person's name.
        address analyst;
        uint256 createdAt;
        uint256 expiresAt;
        Status status;
        bool judgeApproved;
        bool prosecutorApproved;
    }

    struct Evidence {
        uint256 id;
        bytes32 contentHash;
        address collector;
        address currentCustodian;
        uint256 collectedAt;
        bool exists;
    }

    mapping(uint256 => Warrant) public warrants;
    mapping(uint256 => mapping(bytes32 => bool)) public permittedFiles;
    mapping(uint256 => mapping(bytes32 => bool)) public accessLogged;
    mapping(uint256 => Evidence) public evidence;
    mapping(uint256 => bytes32[]) private evidenceExaminations;
    mapping(uint256 => bytes32[]) private custodyHistory;
    mapping(bytes32 => bool) public auditCommitments;

    event WarrantCreated(uint256 indexed warrantId, bytes32 indexed caseRefHash, address indexed analyst, uint256 expiresAt);
    event WarrantApproved(uint256 indexed warrantId, address indexed approver, bool judgeApproval, bool prosecutorApproval);
    event WarrantRevoked(uint256 indexed warrantId, address indexed by);
    event WarrantExpired(uint256 indexed warrantId);
    event FileAccessLogged(uint256 indexed warrantId, bytes32 indexed fileHash, address indexed analyst, uint256 timestamp);
    event EvidenceRegistered(uint256 indexed evidenceId, bytes32 indexed contentHash, address indexed collector);
    event EvidenceTransferred(uint256 indexed evidenceId, address indexed from, address indexed to, bytes32 transferRecordHash);
    event EvidenceVerified(uint256 indexed evidenceId, bytes32 indexed observedHash, bool matches);
    event EvidenceExamined(uint256 indexed evidenceId, bytes32 indexed examinationRecordHash, address indexed examiner);
    event AuditCommitmentRecorded(bytes32 indexed commitment, address indexed recorder);

    modifier onlyJudge() { require(msg.sender == judge, "Only judge"); _; }
    modifier onlyApprover() { require(msg.sender == judge || msg.sender == prosecutor, "Only approver"); _; }

    constructor(address judgeAddress, address prosecutorAddress) {
        require(judgeAddress != address(0) && prosecutorAddress != address(0), "Zero address");
        require(judgeAddress != prosecutorAddress, "Approvers must differ");
        judge = judgeAddress;
        prosecutor = prosecutorAddress;
    }

    function createWarrant(
        string calldata caseRef,
        address analyst,
        uint256 durationSeconds,
        bytes32[] calldata fileHashes
    ) external onlyJudge returns (uint256) {
        require(analyst != address(0), "Invalid analyst");
        require(durationSeconds > 0 && durationSeconds <= 365 days, "Invalid duration");
        require(fileHashes.length > 0, "Add permitted file hashes");
        uint256 id = ++warrantCount;
        uint256 expiry = block.timestamp + durationSeconds;
        warrants[id] = Warrant(id, caseRef, analyst, block.timestamp, expiry, Status.Pending, false, false);
        for (uint256 i = 0; i < fileHashes.length; i++) {
            require(fileHashes[i] != bytes32(0), "Empty file hash");
            permittedFiles[id][fileHashes[i]] = true;
        }
        emit WarrantCreated(id, keccak256(bytes(caseRef)), analyst, expiry);
        return id;
    }

    function approveWarrant(uint256 warrantId) external onlyApprover {
        Warrant storage w = warrants[warrantId];
        require(w.id != 0, "Warrant not found");
        require(w.status == Status.Pending, "Not pending");
        if (msg.sender == judge) w.judgeApproved = true;
        if (msg.sender == prosecutor) w.prosecutorApproved = true;
        if (w.judgeApproved && w.prosecutorApproved) {
            require(block.timestamp < w.expiresAt, "Warrant expired");
            w.status = Status.Active;
        }
        emit WarrantApproved(warrantId, msg.sender, w.judgeApproved, w.prosecutorApproved);
    }

    function revokeWarrant(uint256 warrantId) external onlyApprover {
        Warrant storage w = warrants[warrantId];
        require(w.id != 0, "Warrant not found");
        require(w.status == Status.Pending || w.status == Status.Active, "Cannot revoke");
        w.status = Status.Revoked;
        emit WarrantRevoked(warrantId, msg.sender);
    }

    function expireWarrant(uint256 warrantId) external {
        Warrant storage w = warrants[warrantId];
        require(w.id != 0, "Warrant not found");
        require(w.status == Status.Active || w.status == Status.Pending, "Not expirable");
        require(block.timestamp >= w.expiresAt, "Not expired yet");
        w.status = Status.Expired;
        emit WarrantExpired(warrantId);
    }

    function isWarrantUsable(uint256 warrantId) public view returns (bool) {
        Warrant storage w = warrants[warrantId];
        return w.id != 0 && w.status == Status.Active && block.timestamp < w.expiresAt;
    }

    function logFileAccess(uint256 warrantId, bytes32 fileHash) external {
        Warrant storage w = warrants[warrantId];
        require(isWarrantUsable(warrantId), "Warrant not active or expired");
        require(msg.sender == w.analyst, "Not assigned analyst");
        require(permittedFiles[warrantId][fileHash], "File not permitted");
        accessLogged[warrantId][fileHash] = true;
        emit FileAccessLogged(warrantId, fileHash, msg.sender, block.timestamp);
    }

    function registerEvidence(bytes32 contentHash) external onlyApprover returns (uint256) {
        require(contentHash != bytes32(0), "Empty hash");
        uint256 id = ++evidenceCount;
        evidence[id] = Evidence(id, contentHash, msg.sender, msg.sender, block.timestamp, true);
        custodyHistory[id].push(keccak256(abi.encode(msg.sender, block.timestamp, "COLLECTED")));
        emit EvidenceRegistered(id, contentHash, msg.sender);
        return id;
    }

    function transferEvidence(uint256 evidenceId, address newCustodian, bytes32 transferRecordHash) external {
        Evidence storage e = evidence[evidenceId];
        require(e.exists, "Evidence not found");
        require(msg.sender == e.currentCustodian || msg.sender == judge, "Not custodian");
        require(newCustodian != address(0) && transferRecordHash != bytes32(0), "Invalid transfer");
        address old = e.currentCustodian;
        e.currentCustodian = newCustodian;
        custodyHistory[evidenceId].push(keccak256(abi.encode(old, newCustodian, transferRecordHash, block.timestamp)));
        emit EvidenceTransferred(evidenceId, old, newCustodian, transferRecordHash);
    }

    function verifyEvidence(uint256 evidenceId, bytes32 observedHash) external returns (bool) {
        Evidence storage e = evidence[evidenceId];
        require(e.exists, "Evidence not found");
        bool matches = e.contentHash == observedHash;
        emit EvidenceVerified(evidenceId, observedHash, matches);
        return matches;
    }

    function recordEvidenceExamination(uint256 evidenceId, bytes32 examinationRecordHash) external {
        Evidence storage e = evidence[evidenceId];
        require(e.exists, "Evidence not found");
        require(msg.sender == e.currentCustodian || msg.sender == judge || msg.sender == prosecutor, "Not authorized");
        require(examinationRecordHash != bytes32(0), "Empty record hash");
        evidenceExaminations[evidenceId].push(examinationRecordHash);
        emit EvidenceExamined(evidenceId, examinationRecordHash, msg.sender);
    }

    function recordAuditCommitment(bytes32 commitment) external onlyApprover {
        require(commitment != bytes32(0), "Empty commitment");
        auditCommitments[commitment] = true;
        emit AuditCommitmentRecorded(commitment, msg.sender);
    }

    function getWarrant(uint256 warrantId) external view returns (Warrant memory) {
        require(warrants[warrantId].id != 0, "Warrant not found");
        return warrants[warrantId];
    }

    function getEvidence(uint256 evidenceId) external view returns (Evidence memory) {
        require(evidence[evidenceId].exists, "Evidence not found");
        return evidence[evidenceId];
    }
}
