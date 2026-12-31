// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title DualSigCadastre
 * @notice Phase 4 Evidence-Linked Dual-Signature Cadastral Smart Contract.
 *         Enforces dual signatures (current property owner + government verifier)
 *         before committing any title transfer or parcel mutation. Rejects unilateral actions.
 *         Designed for phased deployment as a tamper-evident evidence layer alongside PostGIS/LADM.
 */
contract DualSigCadastre {
    address public governmentVerifier;

    struct EvidenceHashes {
        bytes32 deedSha256;
        bytes32 surveySha256;
        bytes32 boundarySha256;
        string offchainUri;
    }

    struct ParcelRecord {
        string nib;
        string upin;
        address owner;
        EvidenceHashes evidence;
        bool anassaS4Approved;
        uint256 updatedAt;
        bool exists;
    }

    struct PendingTransfer {
        string nib;
        address fromOwner;
        address toOwner;
        EvidenceHashes newEvidence;
        bool ownerSigned;
        bool verifierSigned;
        bool anassaS4Passed;
        bool executed;
    }

    mapping(string => ParcelRecord) public parcels;
    mapping(bytes32 => PendingTransfer) public pendingTransfers;

    event ParcelRegistered(string indexed nib, string upin, address indexed owner, bytes32 deedSha256);
    event TransferProposed(bytes32 indexed transferId, string indexed nib, address indexed fromOwner, address toOwner);
    event OwnerSigned(bytes32 indexed transferId, address indexed owner);
    event VerifierSigned(bytes32 indexed transferId, address indexed verifier);
    event TransferCommitted(bytes32 indexed transferId, string indexed nib, address indexed newOwner, uint256 timestamp);
    event UnilateralActionRejected(string indexed nib, address indexed caller, string reason);

    modifier onlyVerifier() {
        require(msg.sender == governmentVerifier, "ONLY_GOV_VERIFIER");
        _;
    }

    constructor(address _governmentVerifier) {
        require(_governmentVerifier != address(0), "INVALID_VERIFIER");
        governmentVerifier = _governmentVerifier;
    }

    function registerParcel(
        string calldata nib,
        string calldata upin,
        address owner,
        EvidenceHashes calldata evidence,
        bool anassaS4Passed
    ) external onlyVerifier {
        require(!parcels[nib].exists, "PARCEL_ALREADY_REGISTERED");
        require(anassaS4Passed, "ANASSA_S4_VALIDATION_REQUIRED");

        parcels[nib] = ParcelRecord({
            nib: nib,
            upin: upin,
            owner: owner,
            evidence: evidence,
            anassaS4Approved: true,
            updatedAt: block.timestamp,
            exists: true
        });
        emit ParcelRegistered(nib, upin, owner, evidence.deedSha256);
    }

    function proposeTransfer(
        string calldata nib,
        address toOwner,
        EvidenceHashes calldata newEvidence,
        bool anassaS4Passed
    ) external returns (bytes32 transferId) {
        ParcelRecord storage p = parcels[nib];
        require(p.exists, "PARCEL_NOT_FOUND");
        require(msg.sender == p.owner, "ONLY_OWNER_CAN_PROPOSE");
        require(toOwner != address(0) && toOwner != p.owner, "INVALID_RECIPIENT");
        require(anassaS4Passed, "ANASSA_S4_VALIDATION_REQUIRED");

        transferId = keccak256(abi.encodePacked(nib, p.owner, toOwner, block.timestamp));
        pendingTransfers[transferId] = PendingTransfer({
            nib: nib,
            fromOwner: p.owner,
            toOwner: toOwner,
            newEvidence: newEvidence,
            ownerSigned: true,
            verifierSigned: false,
            anassaS4Passed: true,
            executed: false
        });

        emit TransferProposed(transferId, nib, p.owner, toOwner);
        emit OwnerSigned(transferId, msg.sender);
    }

    function verifierApproveTransfer(bytes32 transferId) external onlyVerifier {
        PendingTransfer storage txReq = pendingTransfers[transferId];
        require(!txReq.executed, "ALREADY_EXECUTED");
        require(txReq.ownerSigned, "OWNER_SIG_MISSING");
        require(txReq.anassaS4Passed, "ANASSA_S4_REQUIRED");

        txReq.verifierSigned = true;
        emit VerifierSigned(transferId, msg.sender);

        _commitTransfer(transferId, txReq);
    }

    /**
     * @notice Explicitly guards against unilateral commit attempts by either party.
     */
    function tryCommitTransfer(bytes32 transferId) external {
        PendingTransfer storage txReq = pendingTransfers[transferId];
        require(!txReq.executed, "ALREADY_EXECUTED");
        if (!(txReq.ownerSigned && txReq.verifierSigned)) {
            emit UnilateralActionRejected(txReq.nib, msg.sender, "DUAL_SIGNATURE_INCOMPLETE");
            revert("UNILATERAL_ACTION_REJECTED");
        }
        _commitTransfer(transferId, txReq);
    }

    function _commitTransfer(bytes32 transferId, PendingTransfer storage txReq) internal {
        ParcelRecord storage p = parcels[txReq.nib];
        p.owner = txReq.toOwner;
        p.evidence = txReq.newEvidence;
        p.updatedAt = block.timestamp;
        txReq.executed = true;

        emit TransferCommitted(transferId, txReq.nib, txReq.toOwner, block.timestamp);
    }
}
