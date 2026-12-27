import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const keyLength = 64;
const scryptOptions = {
  N: 32768,
  r: 8,
  p: 1,
  maxmem: 64 * 1024 * 1024
};

export const hashPassword = async (password) => {
  const salt = randomBytes(16);
  const derivedKey = await scrypt(password, salt, keyLength, scryptOptions);

  return [
    'scrypt',
    scryptOptions.N,
    scryptOptions.r,
    scryptOptions.p,
    salt.toString('base64url'),
    derivedKey.toString('base64url')
  ].join('$');
};

export const verifyPassword = async (password, encodedHash) => {
  const parts = encodedHash.split('$');
  if (
    parts.length !== 6 ||
    parts[0] !== 'scrypt' ||
    Number(parts[1]) !== scryptOptions.N ||
    Number(parts[2]) !== scryptOptions.r ||
    Number(parts[3]) !== scryptOptions.p
  ) {
    return false;
  }

  const salt = Buffer.from(parts[4], 'base64url');
  const expectedKey = Buffer.from(parts[5], 'base64url');
  if (salt.length !== 16 || expectedKey.length !== keyLength) {
    return false;
  }

  const actualKey = await scrypt(password, salt, keyLength, scryptOptions);
  return timingSafeEqual(actualKey, expectedKey);
};
