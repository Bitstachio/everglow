import { Prisma } from "generated/prisma/client";
import { lockForTransaction } from "src/prisma/advisory-lock";

/**
 * Makes counting the nightly totals and correcting a day already counted take
 * turns. Without it, a correction made while a night is being counted would
 * find no row yet, and the row would then be saved without it.
 */
export const lockDailyTotals = (tx: Prisma.TransactionClient): Promise<void> => lockForTransaction(tx, "daily-totals");
