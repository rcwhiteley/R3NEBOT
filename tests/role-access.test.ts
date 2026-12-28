import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasSorteosRole } from '../src/role-access.js';

test('solo autoriza el rol SORTEOS del servidor actual', () => {
  const guildRoles = [
    { id: '1', name: 'SORTEOS' },
    { id: '2', name: 'Administrador' },
    { id: '3', name: 'sorteos' },
  ];
  assert.equal(hasSorteosRole(new Set(['1']), guildRoles), true);
  assert.equal(hasSorteosRole(new Set(['2']), guildRoles), false);
  assert.equal(hasSorteosRole(new Set(['3']), guildRoles), false);
  assert.equal(hasSorteosRole(new Set(['1']), [{ id: '4', name: 'SORTEOS' }]), false);
});
