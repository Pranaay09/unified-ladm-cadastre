/**
 * Phase 4: Runnable SHA-256 Proof-of-Work Blockchain & Dual-Signature Smart Contract
 * - Computes SHA-256 hashes for every deed, survey file, and extracted boundary record.
 * - Stores raw evidence payloads off-chain (simulated content-addressed store) and writes
 *   hashes + metadata onto an append-only PoW blockchain.
 * - Enforces dual signatures (owner wallet + government verifier wallet) before committing
 *   any transfer or mutation; explicitly rejects unilateral actions.
 */

'use strict';

const crypto = require('crypto');

function sha256(input) {
  const data = typeof input === 'string' ? input : JSON.stringify(input);
  return crypto.createHash('sha256').update(data).digest('hex');
}

class PoWBlock {
  constructor(index, timestamp, transactions, previousHash, nonce = 0) {
    this.index = index;
    this.timestamp = timestamp;
    this.transactions = transactions;
    this.previousHash = previousHash;
    this.nonce = nonce;
    this.hash = this.computeHash();
  }

  computeHash() {
    return sha256(
      `${this.index}|${this.timestamp}|${JSON.stringify(this.transactions)}|${this.previousHash}|${this.nonce}`
    );
  }

  mine(difficulty = 3) {
    const target = '0'.repeat(difficulty);
    const start = Date.now();
    while (!this.hash.startsWith(target)) {
      this.nonce += 1;
      this.hash = this.computeHash();
    }
    this.miningTimeMs = Date.now() - start;
    return this;
  }
}

class DualSigPoWLedger {
  constructor({ difficulty = 3, govVerifierWallet = '0xGOV_BPN_VERIFIER_YOG_001' } = {}) {
    this.difficulty = difficulty;
    this.govVerifierWallet = govVerifierWallet;
    this.offchainStore = new Map(); // uri -> raw payload
    this.pendingTransfers = new Map(); // transferId -> state
    this.eventLogs = [];
    this.chain = [this._createGenesisBlock()];
  }

  _createGenesisBlock() {
    const block = new PoWBlock(
      0,
      '2026-01-01T00:00:00.000Z',
      [{ type: 'GENESIS', note: 'Unified Legal/Fiscal LADM Cadastre Evidence Layer (Phase 4)' }],
      '0'.repeat(64)
    );
    return block.mine(this.difficulty);
  }

  getLatestBlock() {
    return this.chain[this.chain.length - 1];
  }

  storeOffchainEvidence(parcelNib, { deedDoc, surveyFile, boundaryGeoJSON }) {
    const sha256Deed = sha256(deedDoc);
    const sha256Survey = sha256(surveyFile);
    const sha256Boundary = sha256(boundaryGeoJSON);
    const uri = `offchain://cadastre/${parcelNib}/${sha256Deed.slice(0, 12)}`;
    this.offchainStore.set(uri, { deedDoc, surveyFile, boundaryGeoJSON, storedAt: new Date().toISOString() });
    return {
      offchain_uri: uri,
      sha256_deed: sha256Deed,
      sha256_survey: sha256Survey,
      sha256_boundary: sha256Boundary,
    };
  }

  /**
   * Registers baseline tamper-evident parcel evidence alongside legacy database.
   */
  recordEvidence({ nib, upin, ownerWallet, govVerifierWallet, evidence, anassaS4Status = 'PASS_C8', note = 'INITIAL_EVIDENCE' }) {
    if (!ownerWallet || !govVerifierWallet) {
      this.eventLogs.push({ event: 'UnilateralActionRejected', nib, reason: 'MISSING_DUAL_SIGNATURE', at: new Date().toISOString() });
      throw new Error('UNILATERAL_ACTION_REJECTED: Both owner and government verifier signatures are required.');
    }
    const tx = {
      tx_hash: '0x' + sha256(`${nib}|${upin}|${ownerWallet}|${govVerifierWallet}|${evidence.sha256_deed}|${Date.now()}`),
      type: note,
      nib,
      upin,
      owner_wallet: ownerWallet,
      gov_verifier_wallet: govVerifierWallet,
      dual_sig_status: 'VERIFIED_DUAL_SIG',
      anassa_s4_status: anassaS4Status,
      ...evidence,
    };
    const block = new PoWBlock(
      this.chain.length,
      new Date().toISOString(),
      [tx],
      this.getLatestBlock().hash
    ).mine(this.difficulty);
    this.chain.push(block);
    this.eventLogs.push({ event: 'EvidenceCommitted', nib, blockIndex: block.index, txHash: tx.tx_hash, at: block.timestamp });
    return { block, tx };
  }

  proposeTransfer({ nib, upin, fromOwnerWallet, toOwnerWallet, toOwnerName, evidence, anassaS4Status, ownerSigned = true }) {
    if (!ownerSigned) {
      throw new Error('OWNER_SIGNATURE_REQUIRED');
    }
    if (anassaS4Status === 'BLOCKED') {
      throw new Error('ANASSA_S4_BLOCKED: Spatial/topology validation failed.');
    }
    const transferId = 'TXF-' + sha256(`${nib}|${fromOwnerWallet}|${toOwnerWallet}|${Date.now()}`).slice(0, 12).toUpperCase();
    const record = {
      transferId,
      nib,
      upin,
      fromOwnerWallet,
      toOwnerWallet,
      toOwnerName,
      evidence,
      ownerSigned: true,
      verifierSigned: false,
      anassaS4Status,
      dual_sig_status: 'PENDING_GOV_SIG',
      executed: false,
      createdAt: new Date().toISOString(),
    };
    this.pendingTransfers.set(transferId, record);
    this.eventLogs.push({ event: 'TransferProposed', transferId, nib, fromOwnerWallet, toOwnerWallet, at: record.createdAt });
    return record;
  }

  /**
   * Attempts to commit a transfer. Explicitly rejects unilateral actions (missing verifier or owner sig).
   */
  commitTransfer(transferId, { verifierWallet, approveAsVerifier = false } = {}) {
    const req = this.pendingTransfers.get(transferId);
    if (!req) throw new Error(`Transfer ${transferId} not found.`);
    if (req.executed) throw new Error(`Transfer ${transferId} already executed.`);

    if (approveAsVerifier) {
      if (verifierWallet !== this.govVerifierWallet) {
        this.eventLogs.push({ event: 'UnilateralActionRejected', transferId, nib: req.nib, reason: 'UNAUTHORIZED_VERIFIER', at: new Date().toISOString() });
        throw new Error('UNAUTHORIZED_VERIFIER: Wallet does not match authoritative government verifier.');
      }
      req.verifierSigned = true;
    }

    if (!(req.ownerSigned && req.verifierSigned)) {
      this.eventLogs.push({
        event: 'UnilateralActionRejected',
        transferId,
        nib: req.nib,
        reason: 'DUAL_SIGNATURE_INCOMPLETE',
        at: new Date().toISOString(),
      });
      throw new Error('UNILATERAL_ACTION_REJECTED: Dual signature (Owner + Government Verifier) required before commit.');
    }

    req.dual_sig_status = 'VERIFIED_DUAL_SIG';
    req.executed = true;
    const committed = this.recordEvidence({
      nib: req.nib,
      upin: req.upin,
      ownerWallet: req.toOwnerWallet,
      govVerifierWallet: verifierWallet,
      evidence: req.evidence,
      anassaS4Status: req.anassaS4Status,
      note: 'TITLE_TRANSFER',
    });
    req.blockIndex = committed.block.index;
    req.txHash = committed.tx.tx_hash;
    this.eventLogs.push({ event: 'TransferCommitted', transferId, nib: req.nib, newOwner: req.toOwnerWallet, at: committed.block.timestamp });
    return { transfer: req, ...committed };
  }

  verifyChainIntegrity() {
    const target = '0'.repeat(this.difficulty);
    for (let i = 0; i < this.chain.length; i++) {
      const b = this.chain[i];
      if (b.hash !== b.computeHash()) {
        return { valid: false, failedAtBlock: b.index, reason: 'HASH_MISMATCH_TAMPER_DETECTED' };
      }
      if (!b.hash.startsWith(target)) {
        return { valid: false, failedAtBlock: b.index, reason: 'POW_DIFFICULTY_INVALID' };
      }
      if (i > 0 && b.previousHash !== this.chain[i - 1].hash) {
        return { valid: false, failedAtBlock: b.index, reason: 'BROKEN_PREV_HASH_LINK' };
      }
    }
    return { valid: true, blockCount: this.chain.length, difficulty: this.difficulty, tipHash: this.getLatestBlock().hash };
  }

  getParcelAuditTrail(nib) {
    const records = [];
    for (const block of this.chain) {
      for (const tx of block.transactions) {
        if (tx.nib === nib) {
          records.push({
            block_index: block.index,
            block_hash: block.hash,
            previous_hash: block.previousHash,
            timestamp: block.timestamp,
            nonce: block.nonce,
            mining_time_ms: block.miningTimeMs || 0,
            ...tx,
          });
        }
      }
    }
    return records;
  }
}

module.exports = { DualSigPoWLedger, PoWBlock, sha256 };
