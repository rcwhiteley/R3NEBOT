export const SORTEOS_ROLE_NAME = 'SORTEOS';

export function hasSorteosRole(
  memberRoleIds: ReadonlySet<string>,
  guildRoles: Iterable<{ id: string; name: string }>,
): boolean {
  for (const role of guildRoles) {
    if (role.name === SORTEOS_ROLE_NAME && memberRoleIds.has(role.id)) return true;
  }
  return false;
}
