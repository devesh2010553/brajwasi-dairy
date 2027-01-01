import { MongoClient } from "mongodb";
export async function connect(uri) {
  if (!uri)
    throw Error(
      "Set MONGODB_URI to a persistent MongoDB database, including the database name.",
    );
  const client = new MongoClient(uri, {
    writeConcern: { w: "majority" },
    serverSelectionTimeoutMS: 12000,
  });
  await client.connect();
  const db = client.db();
  await Promise.all([
    db.collection("customers").createIndex({ email: 1 }, { unique: true }),
    db
      .collection("entries")
      .createIndex({ month: 1, uid: 1, day: 1 }, { unique: true }),
    db.collection("devices").createIndex({ uid: 1 }),
  ]);
  return { client, db };
}
// Only used by local --demo. No external credentials or writes.
export function demoDatabase() {
  const collections = new Map();
  return {
    collection(name) {
      if (collections.has(name)) return collections.get(name);
      const records = new Map();
      const match = (r, q) =>
        r && Object.entries(q).every(([k, v]) => r[k] === v);
      const collection = {
        find(q = {}) {
          return {
            toArray: () => [...records.values()].filter((r) => match(r, q)),
          };
        },
        findOne(q) {
          return this.find(q).toArray()[0];
        },
        insertOne(doc) {
          if (records.has(doc._id))
            throw Object.assign(Error("Duplicate"), { code: 11000 });
          records.set(doc._id, doc);
        },
        updateOne(q, op, options = {}) {
          const r = this.findOne(q);
          if (!r && !options.upsert) return;
          records.set(q._id, { ...q, ...(r || op.$setOnInsert), ...op.$set });
        },
        deleteOne(q) {
          if (this.findOne(q)) records.delete(q._id);
        },
      };
      collections.set(name, collection);
      return collection;
    },
  };
}
export const keyFor = ({ uid, month, day }) =>
  JSON.stringify([uid, month, day]);
