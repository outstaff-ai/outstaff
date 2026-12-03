import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

export const runLevel: Migration = {
  async up(db: Kysely<unknown>) {
    // Runs older than this column keep a null: the level they ran on is not known.
    await db.schema.alterTable("runs").addColumn("level", "text").execute();
  },
};
