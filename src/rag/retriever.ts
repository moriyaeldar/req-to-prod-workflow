import "dotenv/config";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import { loadSections, type Section } from "./sections.js";

const EMBED_MODEL = process.env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-2";
const INDEX_PATH = "data/index.json";
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

type Indexed = Section & { hash: string; vector: number[] };
export type Hit = Section & { score: number };

async function embed(text: string, taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY"): Promise<number[]> {
  for (let i = 0; ; i++) {
    try {
      const r = await ai.models.embedContent({ model: EMBED_MODEL, contents: text, config: { taskType } });
      return r.embeddings![0].values!;
    } catch (e) {
      if (i >= 3) throw e;
      await new Promise((res) => setTimeout(res, 1000 * 2 ** i));
    }
  }
}

/** Builds the index, re-embedding only sections whose text changed. Cached in data/index.json. */
export async function buildIndex(): Promise<Indexed[]> {
  const cached: Indexed[] = existsSync(INDEX_PATH) ? JSON.parse(readFileSync(INDEX_PATH, "utf8")) : [];
  const byHash = new Map(cached.map((c) => [c.hash, c.vector]));
  const out: Indexed[] = [];
  for (const s of loadSections()) {
    const content = `${s.docTitle} (${s.docType}, ${s.status})\n${s.title}\n${s.text}`;
    const hash = createHash("sha256").update(EMBED_MODEL + content).digest("hex");
    const vector = byHash.get(hash) ?? (await embed(content, "RETRIEVAL_DOCUMENT"));
    out.push({ ...s, hash, vector });
  }
  mkdirSync("data", { recursive: true });
  writeFileSync(INDEX_PATH, JSON.stringify(out));
  return out;
}

const cosine = (a: number[], b: number[]) => {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] ** 2; nb += b[i] ** 2; }
  return d / Math.sqrt(na * nb);
};

let index: Indexed[] | null = null;

/** Top-k sections for a query, by cosine similarity. Archived sections can be retrieved but are labeled. */
export async function retrieve(query: string, k = 5): Promise<Hit[]> {
  index ??= await buildIndex();
  const q = await embed(query, "RETRIEVAL_QUERY");
  return index
    .map(({ vector, hash, ...s }) => ({ ...s, score: cosine(q, vector) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

/** Formats retrieved sections for the prompt, with ID and status on every section. */
export function formatContext(hits: Hit[]): string {
  return hits
    .map((h) => `[${h.id}] status=${h.status} type=${h.docType}\n${h.docTitle} / ${h.title}\n${h.text}`)
    .join("\n\n");
}
