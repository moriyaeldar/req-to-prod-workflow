import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Section = {
  id: string; // e.g. SPEC-03#pagination
  docId: string;
  docTitle: string;
  docType: string;
  status: "current" | "archived";
  title: string;
  text: string;
};

/** Splits every knowledge-base document into its "## ID Title" sections, keeping the doc status and type. */
export function loadSections(dir = "knowledge-base"): Section[] {
  const out: Section[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
    const raw = readFileSync(join(dir, file), "utf8");
    const docTitle = raw.match(/^# (.+)$/m)?.[1] ?? file;
    const docId = raw.match(/^Document ID: (.+)$/m)?.[1].trim() ?? file.replace(".md", "");
    const docType = raw.match(/^Type: (.+)$/m)?.[1].trim() ?? "unknown";
    const status = raw.match(/^Status: (.+)$/m)?.[1].trim() === "archived" ? "archived" : "current";
    for (const part of raw.split(/^## /m).slice(1)) {
      const [head, ...body] = part.split("\n");
      const m = head.match(/^(\S+#\S+)\s+(.*)$/);
      if (!m) continue;
      out.push({ id: m[1], docId, docTitle, docType, status, title: m[2], text: body.join("\n").trim() });
    }
  }
  return out;
}
