// Run offline against an unused Atlas database with the original Firebase project.
import { DatabaseSync } from "node:sqlite";
import { connect, keyFor } from "./storage.js";
const source = process.argv[2];
if (!source) throw Error("Provide the path to your saved SQLite database.");
const sqlite = new DatabaseSync(source, { readOnly: true });
const { db, client } = await connect(process.env.MONGODB_URI);
const keys = {
  customers: (r) => r.id,
  rates: () => "default",
  entries: keyFor,
  devices: (r) => r.token,
  mail: (r) => r.hash,
};
try {
  const tables = Object.entries(keys).map(([name, key]) => [
    name,
    sqlite
      .prepare("SELECT * FROM " + name)
      .all()
      .map((r) => ({ _id: key(r), ...r })),
  ]);
  await client.withSession((session) =>
    session.withTransaction(
      async () => {
        for (const [name] of tables) {
          if (await db.collection(name).findOne({}, { session }))
            throw Error("Destination must be empty. No records imported.");
        }
        for (const [name, rows] of tables)
          if (rows.length)
            await db.collection(name).insertMany(rows, { session });
      },
      { writeConcern: { w: "majority" } },
    ),
  );
  for (const [name, rows] of tables) console.log(name, rows.length);
} finally {
  sqlite.close();
  await client.close();
}
