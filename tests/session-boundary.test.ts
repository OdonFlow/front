import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameSessionScope } from '../src/features/access/model/session-boundary.ts';
import { createDatabase } from '../src/features/clinic/model/fixtures.ts';
import { maximumPermissions } from '../src/features/access/model/access.rules.ts';
import type { Session } from '../src/features/access/model/types.ts';

test('polling mantém cache apenas na mesma clínica, usuário, perfil e permissões', () => {
  const user = createDatabase().users[0];
  assert.ok(user);
  const session: Session = {
    clinicId: 'clinic-a',
    user,
    permissions: maximumPermissions(user.role),
    expiresAt: 1000,
    idleMinutes: 60,
    receptionExpenseCapCents: 10000,
  };
  assert.ok(sameSessionScope(session, { ...session, expiresAt: 2000 }));
  for (const changed of [
    { ...session, clinicId: 'clinic-b' },
    { ...session, user: { ...user, id: 'another' } },
    { ...session, user: { ...user, role: 'receptionist' as const } },
    {
      ...session,
      permissions: { ...session.permissions, 'agenda.view': !session.permissions['agenda.view'] },
    },
  ])
    assert.equal(sameSessionScope(session, changed), false);
  assert.equal(sameSessionScope(session, null), false);
  assert.equal(sameSessionScope(null, null), true);
});
