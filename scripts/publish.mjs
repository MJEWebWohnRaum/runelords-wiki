// Veröffentlicht die Spieler-Notizen aus dem Obsidian-Vault ins Wiki.
// Quelle der Wahrheit bleibt der Vault: content/ wird bei jedem Lauf komplett neu erzeugt.
// Aufruf: node scripts/publish.mjs [Pfad zum Kampagnenordner im Vault]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(repoRoot, "content");

// Kein Argument gegeben: den Vault-Pfad nehmen, der auf dieser Maschine existiert
// (Windows-Dropbox oder Mac-Dropbox). Existiert keiner der beiden, Fehler mit beiden
// geprüften Pfaden zeigen statt stillschweigend einen falschen zu nehmen.
const knownVaultPaths = [
  "D:/Data/Dropbox/00ObsidianVault/2-areas/rpg/runelords",
  "/Users/marcelje/Library/CloudStorage/Dropbox/00ObsidianVault/2-areas/rpg/runelords",
];
const source = process.argv[2] ?? knownVaultPaths.find((p) => fs.existsSync(p));
if (!source) {
  throw new Error(
    `Keiner der bekannten Vault-Pfade existiert auf dieser Maschine:\n  ` +
      knownVaultPaths.join("\n  ") +
      `\nPfad explizit als Argument übergeben: node scripts/publish.mjs <Pfad>`,
  );
}

// Nur diese Ordner gehen raus. Spoilers/ (Spielleiterbuch) ist bewusst NICHT dabei.
const folders = {
  Sessions: { title: "Spielberichte", intro: "Was bisher geschah — ein Bericht pro Spielabend." },
  PCs: { title: "Die Gruppe", intro: "Unsere Heldinnen und Helden." },
  NPCs: { title: "Personen", intro: "Leute, denen die Gruppe begegnet ist oder von denen sie gehört hat." },
  Places: { title: "Orte", intro: "Orte, die die Gruppe besucht hat oder kennt." },
  Knowledge: { title: "Wissen über die Welt", intro: "Allgemeines über Golarion und Varisia, das jeder Einheimische weiß." },
};

// Wörter, die nie im öffentlichen Wiki auftauchen dürfen. Treffer brechen den Lauf ab.
const forbidden = [/Spoilers\//i, /Spielleiterbuch/i, /Adventure Path/i];

// ---------- Helfer ----------

function splitFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  return m ? { fm: m[1], body: text.slice(m[0].length) } : { fm: "", body: text };
}

function fmValue(fm, key) {
  const m = fm.match(new RegExp(`^${key}:\\s*(.*)$`, "m"));
  if (!m) return undefined;
  return m[1].trim().replace(/^["']|["']$/g, "");
}

function fmList(fm, key) {
  const inline = fm.match(new RegExp(`^${key}:\\s*\\[(.*)\\]\\s*$`, "m"));
  if (inline) return inline[1].split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
  const block = fm.match(new RegExp(`^${key}:\\s*\\r?\\n((?:\\s+-\\s.*\\r?\\n?)+)`, "m"));
  if (block) return block[1].split(/\r?\n/).map((l) => l.replace(/^\s+-\s*/, "").trim().replace(/^["']|["']$/g, "")).filter(Boolean);
  return [];
}

const q = (s) => JSON.stringify(s);

// "Session 01 - Ankunft in Sandpoint" -> "Session 01 – Ankunft in Sandpoint"
const sessionShort = (name) => name.replace(" - ", " – ");

// ---------- 1. Einlesen ----------

const notes = [];
for (const folder of Object.keys(folders)) {
  const dir = path.join(source, folder);
  if (!fs.existsSync(dir)) continue;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
    const raw = fs.readFileSync(path.join(dir, file), "utf8").replace(/\r\n/g, "\n");
    const { fm, body } = splitFrontmatter(raw);
    const name = file.slice(0, -3);
    const h1 = body.match(/^# (.+)$/m)?.[1].trim();
    let title = h1 ?? name;
    let subtitle;
    if (folder === "Sessions") {
      title = sessionShort(name);
      const full = fmValue(fm, "title") ?? h1 ?? "";
      subtitle = full.includes(":") ? full.slice(full.indexOf(":") + 1).trim() : undefined;
    }
    notes.push({
      folder, file, name, fm, body, title, subtitle,
      summary: fmValue(fm, "summary"),
      aliases: fmList(fm, "aliases"),
      tags: fmList(fm, "tags").filter((t) => !["pathfinder", "runelords", "rpg", "pc", "session-summary"].includes(t)),
    });
  }
}
const byName = new Map(notes.map((n) => [n.name, n]));

// ---------- 1b. Bilder ----------
// Eingebettete Bilder (![[bild.png|500]]) werden mitkopiert. Gesucht wird in allen
// veröffentlichten Ordnern samt Unterordnern (z. B. NPCs/Anhänge/), niemals in Spoilers/.

const imageExt = /\.(png|jpe?g|gif|webp|svg|avif)$/i;
const imageIndex = new Map(); // Dateiname -> absoluter Pfad
function indexImages(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) indexImages(full);
    else if (imageExt.test(entry.name) && !imageIndex.has(entry.name)) imageIndex.set(entry.name, full);
  }
}
for (const folder of Object.keys(folders)) indexImages(path.join(source, folder));

const images = new Map(); // Zielpfad relativ zu content/ -> Quellpfad
const missingImages = [];
for (const n of notes) {
  for (const m of n.body.matchAll(/!\[\[([^\]|#]+?)(?:\|[^\]]*)?\]\]/g)) {
    const ref = m[1].trim();
    if (!imageExt.test(ref)) continue;
    const src = imageIndex.get(path.basename(ref));
    if (src) images.set(path.join(n.folder, "Anhänge", path.basename(ref)), src);
    else missingImages.push(`${n.folder}/${n.file}: ${ref}`);
  }
}

// ---------- 2. Umwandeln ----------

function transformBody(n) {
  let b = n.body;

  // Erste H1 entfernen (egal wo sie steht) — Quartz zeigt den Titel selbst an.
  b = b.replace(/^# .+\n*/m, "");
  if (n.subtitle) b = `*${n.subtitle}*\n\n` + b;

  // Interne Arbeitsabschnitte entfernen.
  b = b.replace(/^## Vorgeschlagene neue Notizen[\s\S]*?(?=^## |(?![\s\S]))/m, "");

  // "Öffentlich bekannt" (Ortswissen aus dem Abenteuerbuch, nicht erspielt) bleibt im Vault.
  // Ins Wiki kommt nur, was die Gruppe am Tisch selbst erfahren hat.
  b = b.replace(/^## Öffentlich bekannt[\s\S]*?(?=^## |(?![\s\S]))/gm, "");

  // Hinweise auf Arbeitsdateien und Vault-Felder entfernen.
  b = b.replace(/\s*\(`[^`]*\.(xlsx|pdf|docx?)`\)/g, "");
  b = b.replace(/ ?[^.\n]*`disposition`[^.\n]*\./g, "");
  b = b.replace(/\s*Werte( und Klasse)? noch nicht aus dem Charakterbogen übernommen\./g, "");

  // Verbleibende Code-Formatierung zu normalem Text.
  b = b.replace(/`([^`\n]+)`/g, "$1");

  // Links ohne Anzeigetext bekommen den lesbaren Namen ("PC Citral" -> "Citral").
  // In Tabellenzeilen muss der Trenner als \| stehen, sonst zerfällt die Zelle.
  b = b
    .split("\n")
    .map((line) => {
      const sep = line.trimStart().startsWith("|") ? "\\|" : "|";
      return line.replace(/\[\[([^\]|#\\]+)(#[^\]|\\]*)?\]\]/g, (all, target, anchor = "") => {
        const t = byName.get(target.trim());
        return t ? `[[${target}${anchor}${sep}${t.title}]]` : all;
      });
    })
    .join("\n");

  return b.replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

function frontmatter(n) {
  const lines = [`title: ${q(n.title)}`];
  if (n.summary) lines.push(`description: ${q(n.summary)}`);
  if (n.aliases.length) lines.push(`aliases: [${n.aliases.map(q).join(", ")}]`);
  if (n.tags.length) lines.push(`tags: [${n.tags.join(", ")}]`);
  return `---\n${lines.join("\n")}\n---\n\n`;
}

// ---------- 3. Startseite und Ordnerseiten ----------

const link = (n) => `[[${n.name}|${n.title}]]`;
const inFolder = (f) => notes.filter((n) => n.folder === f);

function playerOf(n) {
  return n.body.match(/^\*\*Spieler(?:in)?:\*\*\s*(.+)$/m)?.[1].trim() ?? "";
}

function indexPage() {
  const sessions = inFolder("Sessions");
  const latest = sessions.at(-1);
  const out = [];
  out.push(`---\ntitle: "Rise of the Runelords"\n---\n`);
  out.push(`Willkommen in unserem Kampagnen-Wiki! Hier sammeln wir, was unsere Gruppe in der Pathfinder-Kampagne *Rise of the Runelords* erlebt hat: Spielberichte, Personen, Orte und ein bisschen Hintergrundwissen über die Welt.\n`);
  out.push(`Unsere Geschichte beginnt in **Sandpoint**, einer kleinen Küstenstadt in Varisia. Gespielt wird donnerstags, Spielleiter ist Thomas.\n`);
  out.push(`> [!tip] So findest du dich zurecht\n> Klicke auf einen der Namen unten, um mehr zu lesen. Links im Text führen dich weiter zu Personen und Orten. Oben links gibt es eine Suche.\n`);
  if (latest) out.push(`## Zuletzt gespielt\n\n${link(latest)}${latest.subtitle ? ` — ${latest.subtitle}` : ""}\n`);
  out.push(`## Die Gruppe\n\n| Figur | gespielt von | Kurz gesagt |\n| :--- | :--- | :--- |`);
  for (const n of inFolder("PCs")) out.push(`| ${link(n).replace("|", "\\|")} |${playerOf(n)} | ${n.summary ?? ""} |`);
  out.push("");
  out.push(`## Alle Spielberichte\n`);
  for (const n of sessions) out.push(`- ${link(n)}${n.subtitle ? ` — ${n.subtitle}` : ""}`);
  out.push("");
  out.push(`## Personen\n`);
  for (const n of inFolder("NPCs")) out.push(`- ${link(n)}${n.summary ? ` — ${n.summary}` : ""}`);
  out.push("");
  out.push(`## Orte\n`);
  for (const n of inFolder("Places")) out.push(`- ${link(n)}${n.summary ? ` — ${n.summary}` : ""}`);
  out.push("");
  out.push(`## Wissen über die Welt\n`);
  for (const n of inFolder("Knowledge")) out.push(`- ${link(n)}`);
  out.push("");
  return out.join("\n");
}

function folderPage(folder) {
  const { title, intro } = folders[folder];
  return `---\ntitle: ${q(title)}\n---\n\n${intro}\n`;
}

// ---------- 4. Schreiben ----------

if (!notes.length) throw new Error(`Keine Notizen in ${source} gefunden — Pfad prüfen.`);

const pages = [];
for (const n of notes) pages.push([path.join(n.folder, n.file), frontmatter(n) + transformBody(n)]);
for (const folder of Object.keys(folders)) if (inFolder(folder).length) pages.push([path.join(folder, "index.md"), folderPage(folder)]);
pages.push(["index.md", indexPage()]);

// Erst alles prüfen, dann schreiben — bei einem Treffer bleibt content/ unverändert.
for (const [rel, text] of pages) {
  for (const re of forbidden) {
    if (re.test(text)) throw new Error(`Abbruch: "${rel}" enthält verbotenen Begriff ${re}. Nichts veröffentlicht.`);
  }
}

fs.rmSync(target, { recursive: true, force: true });
for (const [rel, text] of pages) {
  const p = path.join(target, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, "utf8");
}

for (const [rel, src] of images) {
  const p = path.join(target, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.copyFileSync(src, p);
}

console.log(`${pages.length} Seiten und ${images.size} Bilder nach content/ geschrieben (Quelle: ${source}).`);
if (missingImages.length) console.warn(`Warnung: ${missingImages.length} Bild(er) nicht gefunden:\n  ` + missingImages.join("\n  "));
