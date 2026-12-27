import assert from 'node:assert/strict';
import test from 'node:test';
import { hashPassword, verifyPassword } from '../shared/password.mjs';

test('password hashes do not expose the password and verify safely', async () => {
  const password = 'test-only-family-password';
  const encodedHash = await hashPassword(password);

  assert.notEqual(encodedHash, password);
  assert.match(encodedHash, /^scrypt\$32768\$8\$1\$/);
  assert.equal(await verifyPassword(password, encodedHash), true);
  assert.equal(await verifyPassword('incorrect-password', encodedHash), false);
});

test('malformed password hashes are rejected', async () => {
  assert.equal(await verifyPassword('anything', 'not-a-password-hash'), false);
});
