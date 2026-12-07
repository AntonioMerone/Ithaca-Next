import { sha256 } from '../vendor/noble-hashes-2.2.0/sha2.js';
import { bytesToHex } from '../vendor/noble-hashes-2.2.0/utils.js';

export const fingerprint = () => sha256.create();
export const fingerprintHex = hash => bytesToHex(hash.digest());
