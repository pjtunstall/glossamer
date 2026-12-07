import { getSql, sqlTx } from "@/lib/server/postgres";
import { sql } from "drizzle-orm";

export async function withUser<T>(
  userId: string,
  run: (tx: sqlTx) => T | PromiseLike<T>,
): Promise<T> {
  return getSql().transaction(async (tx: sqlTx) => {
    await tx.execute(
      sql`select set_config('glossamer.user_id', ${userId}, true)`,
    );
    return await run(tx);
  });
}
