/**
 * Semantic (meaning-based) search over projects, project files and SOWs, so "online store with card payments"
 * finds a project described as "e-commerce checkout with Stripe".
 *
 * Text is split into chunks and embedded with any OpenAI-compatible embeddings endpoint (OpenAI by default; also
 * works with Ollama, LM Studio, Together, Mistral, ...). Vectors are stored in MongoDB and searched in memory per
 * organization (cached), so no vector-search index is needed. Disabled (keyword search only) when no embeddings
 * key or endpoint is configured.
 *
 *   TEKI_EMBEDDINGS_API_KEY   (falls back to OPENAI_API_KEY)
 *   TEKI_EMBEDDINGS_BASE_URL  (optional; e.g. http://localhost:11434/v1 for Ollama)
 *   TEKI_EMBEDDINGS_MODEL     (default text-embedding-3-small)
 *   TEKI_EMBEDDINGS_DIMENSIONS (default 512 for OpenAI text-embedding-3 models, else the model's own size)
 */
import crypto from "node:crypto";
import { Binary } from "mongodb";
import OpenAI from "openai";
import { col, type EmbeddingDoc } from "./db.js";

type Source = EmbeddingDoc["source"];

const CHUNK_CHARS = 1500;
const CHUNK_OVERLAP = 200;
const MAX_CHUNKS = 40;
const BATCH = 64;

function settings() {
  const baseURL = process.env.TEKI_EMBEDDINGS_BASE_URL?.trim() || undefined;
  const apiKey = process.env.TEKI_EMBEDDINGS_API_KEY?.trim() || (baseURL ? "" : process.env.OPENAI_API_KEY?.trim()) || "";
  const model = process.env.TEKI_EMBEDDINGS_MODEL?.trim() || "text-embedding-3-small";
  const dimEnv = Number(process.env.TEKI_EMBEDDINGS_DIMENSIONS);
  const dimensions = dimEnv > 0 ? dimEnv : !baseURL && model.startsWith("text-embedding-3") ? 512 : undefined;
  return { baseURL, apiKey, model, dimensions, enabled: Boolean(apiKey || baseURL) };
}

export function embeddingsEnabled(): boolean {
  return settings().enabled;
}

/** Model id stored with each vector; vectors from another model/size are ignored and rebuilt. */
const modelKey = () => {
  const s = settings();
  return `${s.baseURL ?? "openai"}|${s.model}|${s.dimensions ?? ""}`;
};

let client: OpenAI | null = null;
let clientKey = "";
function getClient(): OpenAI {
  const s = settings();
  const key = `${s.baseURL}|${s.apiKey}`;
  if (!client || key !== clientKey) {
    client = new OpenAI({ apiKey: s.apiKey || "not-needed", baseURL: s.baseURL, timeout: 60_000, maxRetries: 2 });
    clientKey = key;
  }
  return client;
}

function normalize(v: number[]): Float32Array {
  const out = new Float32Array(v.length);
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) out[i] = v[i]! / n;
  return out;
}

async function embed(texts: string[]): Promise<Float32Array[]> {
  const s = settings();
  const out: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const res = await getClient().embeddings.create({ model: s.model, input: texts.slice(i, i + BATCH), ...(s.dimensions ? { dimensions: s.dimensions } : {}) });
    const sorted = [...res.data].sort((a, b) => a.index - b.index);
    for (const d of sorted) out.push(normalize(d.embedding as number[]));
  }
  return out;
}

const toBinary = (v: Float32Array) => new Binary(Buffer.from(v.buffer, v.byteOffset, v.byteLength));
function fromBinary(b: Binary): Float32Array {
  const buf = Buffer.from(b.buffer);
  const copy = new ArrayBuffer(buf.length);
  new Uint8Array(copy).set(buf);
  return new Float32Array(copy);
}

/** Splits text into overlapping chunks, preferring paragraph and line boundaries. */
export function chunkText(text: string): string[] {
  const clean = text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length && chunks.length < MAX_CHUNKS) {
    let end = Math.min(start + CHUNK_CHARS, clean.length);
    if (end < clean.length) {
      const window = clean.slice(start, end);
      const cut = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf("\n"), window.lastIndexOf(". "));
      if (cut > CHUNK_CHARS / 2) end = start + cut + 1;
    }
    chunks.push(clean.slice(start, end).trim());
    if (end >= clean.length) break;
    start = Math.max(end - CHUNK_OVERLAP, start + 1);
  }
  return chunks.filter(Boolean);
}

/** The text to embed for a source, or null when it no longer exists. */
async function loadSource(source: Source, id: string): Promise<{ orgId: string; projectId: string | null; text: string } | null> {
  if (source === "project") {
    const p = await (await col.projects()).findOne({ _id: id });
    if (!p) return null;
    const text = [
      `Project: ${p.name}`,
      p.client && `Client: ${p.client}`,
      p.tags.length && `Tags: ${p.tags.join(", ")}`,
      p.repos.length && `Repositories: ${p.repos.map((r) => r.fullName.replace(/[/_-]/g, " ")).join(", ")}`,
      p.links.length && `Links: ${p.links.map((l) => [l.label, l.kind, l.note].filter(Boolean).join(" ")).join("; ")}`,
      p.description,
    ]
      .filter(Boolean)
      .join("\n");
    return { orgId: p.orgId, projectId: p._id, text };
  }
  if (source === "file") {
    const f = await (await col.projectFiles()).findOne({ _id: id });
    if (!f) return null;
    const head = `${f.kind === "screenshot" ? "Screenshot" : "Document"}: ${f.title}${f.caption ? `\n${f.caption}` : ""}`;
    return { orgId: f.orgId, projectId: f.projectId, text: f.kind === "document" && f.text ? `${head}\n${f.text}` : head };
  }
  const s = await (await col.sows()).findOne({ _id: id });
  if (!s) return null;
  return { orgId: s.orgId, projectId: s.projectId ?? null, text: `Scope of work: ${s.title}\n${s.text}` };
}

// ---------- In-memory index per organization ----------

interface Entry {
  projectId: string | null;
  source: Source;
  sourceId: string;
  text: string;
  vector: Float32Array;
}

const cache = new Map<string, Promise<Entry[]>>();

export function invalidateEmbeddings(orgId: string): void {
  cache.delete(orgId);
}

function entriesFor(orgId: string): Promise<Entry[]> {
  let p = cache.get(orgId);
  if (!p) {
    const model = modelKey();
    p = (async () => {
      const docs = await (await col.embeddings()).find({ orgId, model }, { projection: { hash: 0, model: 0, updatedAt: 0, orgId: 0 } }).toArray();
      return docs.map((d) => ({ projectId: d.projectId, source: d.source, sourceId: d.sourceId, text: d.text, vector: fromBinary(d.vector) }));
    })().catch((err) => {
      cache.delete(orgId);
      throw err;
    });
    cache.set(orgId, p);
  }
  return p;
}

// ---------- Keeping vectors in sync ----------

/** (Re-)embeds one source if its text changed; removes its vectors when it's gone or empty. */
export async function syncSource(source: Source, id: string): Promise<void> {
  if (!embeddingsEnabled()) return;
  const coll = await col.embeddings();
  const doc = await loadSource(source, id);
  const existing = await coll.findOne({ source, sourceId: id, chunk: 0 }, { projection: { hash: 1, orgId: 1, projectId: 1 } });
  if (!doc || !doc.text.trim()) {
    if (existing) {
      await coll.deleteMany({ source, sourceId: id });
      invalidateEmbeddings(existing.orgId);
    }
    return;
  }
  const model = modelKey();
  const hash = crypto.createHash("sha256").update(model).update("\0").update(doc.text).digest("hex");
  if (existing?.hash === hash) {
    // Same text; the SOW may have been attached to another project, or the project moved to another org.
    if (existing.projectId !== doc.projectId || existing.orgId !== doc.orgId) {
      await coll.updateMany({ source, sourceId: id }, { $set: { projectId: doc.projectId, orgId: doc.orgId } });
      invalidateEmbeddings(existing.orgId);
      invalidateEmbeddings(doc.orgId);
    }
    return;
  }
  const chunks = chunkText(doc.text);
  const vectors = await embed(chunks);
  const now = new Date();
  await coll.deleteMany({ source, sourceId: id });
  if (chunks.length) {
    await coll.insertMany(
      chunks.map((text, i) => ({
        _id: `${source}:${id}:${i}`,
        orgId: doc.orgId,
        projectId: doc.projectId,
        source,
        sourceId: id,
        chunk: i,
        text,
        hash,
        model,
        vector: toBinary(vectors[i]!),
        updatedAt: now,
      })),
    );
  }
  if (existing && existing.orgId !== doc.orgId) invalidateEmbeddings(existing.orgId);
  invalidateEmbeddings(doc.orgId);
}

// Debounced background queue: edits save a field at a time, so wait a moment and embed once.
const pending = new Map<string, NodeJS.Timeout>();
let chain: Promise<void> = Promise.resolve();

export function queueSync(source: Source, id: string): void {
  if (!embeddingsEnabled()) return;
  const key = `${source}:${id}`;
  clearTimeout(pending.get(key));
  pending.set(
    key,
    setTimeout(() => {
      pending.delete(key);
      chain = chain.then(() => syncSource(source, id)).catch((err) => console.warn(`[embeddings] ${key}: ${(err as Error).message}`));
    }, 2000),
  );
}

/** Drop vectors of deleted sources right away. */
export async function removeSources(orgId: string, filter: { projectId?: string; source?: Source; sourceIds?: string[] }): Promise<void> {
  const q: Record<string, unknown> = { orgId };
  if (filter.projectId) q.projectId = filter.projectId;
  if (filter.source) q.source = filter.source;
  if (filter.sourceIds) q.sourceId = { $in: filter.sourceIds };
  await (await col.embeddings()).deleteMany(q);
  invalidateEmbeddings(orgId);
}

/** Embeds everything that's missing or stale. Runs in the background at startup. */
export async function backfillEmbeddings(): Promise<void> {
  if (!embeddingsEnabled()) {
    console.log("[embeddings] disabled (set TEKI_EMBEDDINGS_API_KEY or OPENAI_API_KEY for meaning-based project search)");
    return;
  }
  const model = modelKey();
  const coll = await col.embeddings();
  await coll.deleteMany({ model: { $ne: model } }); // from a previous model: rebuilt below
  const have = new Set((await coll.find({ chunk: 0 }, { projection: { source: 1, sourceId: 1 } }).toArray()).map((d) => `${d.source}:${d.sourceId}`));
  const all: [Source, string][] = [
    ...(await (await col.projects()).find({}, { projection: { _id: 1 } }).toArray()).map((d) => ["project", d._id] as [Source, string]),
    ...(await (await col.projectFiles()).find({}, { projection: { _id: 1 } }).toArray()).map((d) => ["file", d._id] as [Source, string]),
    ...(await (await col.sows()).find({}, { projection: { _id: 1 } }).toArray()).map((d) => ["sow", d._id] as [Source, string]),
  ];
  const missing = all.filter(([s, id]) => !have.has(`${s}:${id}`));
  let done = 0;
  for (const [s, id] of missing) {
    try {
      await syncSource(s, id);
      done++;
    } catch (err) {
      console.warn(`[embeddings] backfill stopped after ${done}/${missing.length}: ${(err as Error).message}`);
      return;
    }
  }
  console.log(`[embeddings] ready (${settings().model}${done ? `, embedded ${done} new item(s)` : ""})`);
}

// ---------- Search ----------

export interface SemanticHit {
  projectId: string | null;
  source: Source;
  sourceId: string;
  text: string;
  score: number;
}

/** Most similar chunks (best per source) for a query, excluding hidden projects. Empty when disabled or failing. */
export async function semanticSearch(orgId: string, query: string, hidden: string[], limit = 40): Promise<SemanticHit[]> {
  if (!embeddingsEnabled() || !query.trim()) return [];
  try {
    const [[q], entries] = await Promise.all([embed([query.slice(0, 4000)]), entriesFor(orgId)]);
    const hide = new Set(hidden);
    const best = new Map<string, SemanticHit>();
    for (const e of entries) {
      if (e.projectId && hide.has(e.projectId)) continue;
      if (e.vector.length !== q!.length) continue;
      let dot = 0;
      for (let i = 0; i < q!.length; i++) dot += q![i]! * e.vector[i]!;
      const key = `${e.source}:${e.sourceId}`;
      if ((best.get(key)?.score ?? -1) < dot) best.set(key, { projectId: e.projectId, source: e.source, sourceId: e.sourceId, text: e.text, score: dot });
    }
    return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  } catch (err) {
    console.warn(`[embeddings] search failed, using keyword search only: ${(err as Error).message}`);
    return [];
  }
}
