// The network guard: which addresses a public website can never live at, in every spelling, and a lookup that connects to the address it checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateAddress, publicLookup } from '../engine/server/netguard.mjs';

test('private, loopback, link-local and reserved addresses are refused, in every spelling', () => {
  for (const ip of ['127.0.0.1', '127.1.2.3', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::', '::1', 'fd00::1', 'fc00::1', 'fe80::1', 'fe80::1%en0', 'ff02::1', 'fec0::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a00:1', '::ffff:c0a8:101', '::127.0.0.1', '::7f00:1', '64:ff9b::7f00:1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', '2002:a9fe:a9fe::1', '2001:0:1:2::3', '2001:db8::1',
    'not an ip', '', null, undefined]) assert.ok(isPrivateAddress(ip), `${ip} must be refused`);
});

test('public addresses are allowed', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '151.101.1.140', '172.32.0.1', '100.63.255.255', '192.0.3.1', '2606:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8', '::ffff:808:808', '64:ff9b::808:808', '2002:808:808::1'])
    assert.ok(!isPrivateAddress(ip), `${ip} must be allowed`);
});

test('the lookup refuses a name that resolves to this computer, and says why', async () => {
  const err = await new Promise((resolve) => publicLookup('localhost', {}, (e) => resolve(e)));
  assert.equal(err.code, 'EPRIVATE');
  const err2 = await new Promise((resolve) => publicLookup('localhost', { all: true }, (e) => resolve(e)));
  assert.equal(err2.code, 'EPRIVATE');
});
