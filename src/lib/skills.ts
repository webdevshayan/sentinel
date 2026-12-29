// Sentinel skills — the vendored tstack pack (MIT, github.com/t3dotgg/tstack)
// plus any user-added skill directories. Agents can list and read them.

import fs from "node:fs";
import path from "node:path";

function skillsRoot(): string {
  // works from the repo root in dev and from the traced bundle on Vercel
  return path.join(process.cwd(), "skills");
}

export function listSkills(): { id: string; title: string; summary: string }[] {
  const root = skillsRoot();
  let out: { id: string; title: string; summary: string }[] = [];
  try {
    for (const dir of fs.readdirSync(root)) {
      const p = path.join(root, dir, "SKILL.md");
      if (!fs.existsSync(p)) continue;
      const md = fs.readFileSync(p, "utf8");
      const title = /^#\s+(.+)$/m.exec(md)?.[1] ?? dir;
      const summary = md.split("\n").filter((l) => l.trim() && !l.startsWith("#") && !l.startsWith("---"))[0]?.slice(0, 140) ?? "";
      out.push({ id: dir, title, summary });
    }
  } catch {
    /* no skills dir — honest empty */
  }
  return out;
}

export function readSkill(id: string): string | null {
  const clean = String(id).replace(/[^\w.-]+/g, "");
  const p = path.join(skillsRoot(), clean, "SKILL.md");
  try {
    return fs.readFileSync(p, "utf8").slice(0, 12000);
  } catch {
    return null;
  }
}
