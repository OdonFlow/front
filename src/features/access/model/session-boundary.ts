import type { Session } from './types.ts';

export function sameSessionScope(
  before: Session | null | undefined,
  after: Session | null,
): boolean {
  if (!before || !after) return before === after;
  return (
    before.clinicId === after.clinicId &&
    before.user.id === after.user.id &&
    before.user.role === after.user.role &&
    Object.entries(before.permissions).every(
      ([permission, allowed]) => Reflect.get(after.permissions, permission) === allowed,
    )
  );
}
