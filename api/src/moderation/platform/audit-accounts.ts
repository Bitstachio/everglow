import { Prisma } from "generated/prisma/client";
import { AdminAuditAccountDto } from "./dto/admin-audit-account.dto";

/**
 * The accounts an audit entry names, as they are now. One that is deleted or on
 * its way out keeps its id and no name (docs/account-deletion.md §5).
 */
export const findAuditAccounts = async (
  db: Prisma.TransactionClient,
  userIds: string[],
): Promise<(userId: string) => AdminAuditAccountDto> => {
  const users = await db.user.findMany({
    where: { id: { in: userIds }, deletionStartedAt: null },
    select: { id: true, details: { select: { name: true, username: true } } },
  });
  const detailsOf = new Map(users.map(({ id, details }) => [id, details]));
  return (id) => {
    const details = detailsOf.get(id);
    return { id, name: details?.name ?? null, username: details?.username ?? null };
  };
};
