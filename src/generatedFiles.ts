/**
 * Files the agent creates in a chat (create_file tool). Private like the chat itself: only the chat's author, while
 * still a member of its organization, can download them. Bytes live in GridFS (bucket "generated_files", same _id).
 */
import crypto from "node:crypto";
import { GridFSBucket, type Collection } from "mongodb";
import { getDb } from "./db.js";

export interface GeneratedFileDoc {
  _id: string;
  userId: string;
  orgId: string;
  conversationId: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: Date;
}

/** Biggest file the agent may create. */
export const MAX_GENERATED_BYTES = 15 * 1024 * 1024;
/** Most files kept per chat (oldest are removed first). */
const MAX_PER_CHAT = 50;

let bucket: GridFSBucket | null = null;
let indexed = false;

async function files(): Promise<{ col: Collection<GeneratedFileDoc>; bucket: GridFSBucket }> {
  const db = await getDb();
  const col = db.collection<GeneratedFileDoc>("generated_files");
  if (!indexed) {
    indexed = true;
    await col.createIndex({ userId: 1, conversationId: 1, createdAt: -1 });
  }
  bucket ??= new GridFSBucket(db, { bucketName: "generated_files" });
  return { col, bucket };
}

/**
 * Download link. The file name rides along as the last path segment so the chat can always show the real name and
 * type, even when the model words the link text differently ("Download the report (PDF)").
 */
export const downloadUrl = (conversationId: string, fileId: string, name?: string) =>
  `/api/conversations/${conversationId}/files/${fileId}${name ? `/${encodeURIComponent(name)}` : ""}`;

export async function saveGeneratedFile(input: { userId: string; orgId: string; conversationId: string; name: string; mimeType: string; data: Buffer }): Promise<GeneratedFileDoc> {
  if (input.data.length > MAX_GENERATED_BYTES) throw new Error(`The file is too large (${Math.round(input.data.length / 1048576)} MB; the limit is 15 MB).`);
  const { col, bucket } = await files();
  const doc: GeneratedFileDoc = {
    _id: crypto.randomUUID(),
    userId: input.userId,
    orgId: input.orgId,
    conversationId: input.conversationId,
    name: input.name,
    mimeType: input.mimeType,
    size: input.data.length,
    createdAt: new Date(),
  };
  await new Promise<void>((resolve, reject) => {
    const up = bucket.openUploadStreamWithId(doc._id as never, doc.name, { metadata: { conversationId: doc.conversationId } });
    up.on("error", reject).on("finish", () => resolve());
    up.end(input.data);
  });
  await col.insertOne(doc);
  // Keep each chat's pile bounded.
  const extra = await col.find({ userId: doc.userId, conversationId: doc.conversationId }).sort({ createdAt: -1 }).skip(MAX_PER_CHAT).toArray();
  for (const old of extra) await removeOne(old._id);
  return doc;
}

export async function openGeneratedFile(userId: string, conversationId: string, fileId: string) {
  const { col, bucket } = await files();
  const doc = await col.findOne({ _id: fileId, userId, conversationId });
  if (!doc) return null;
  return { doc, stream: bucket.openDownloadStream(doc._id as never) };
}

async function removeOne(id: string) {
  const { col, bucket } = await files();
  await bucket.delete(id as never).catch(() => undefined);
  await col.deleteOne({ _id: id });
}

/** Called when a chat is deleted. */
export async function deleteGeneratedFiles(userId: string, conversationId: string): Promise<void> {
  const { col } = await files();
  const docs = await col.find({ userId, conversationId }, { projection: { _id: 1 } }).toArray();
  for (const d of docs) await removeOne(d._id);
}
