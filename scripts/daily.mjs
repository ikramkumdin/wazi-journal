// Wazi Journal: builds one daily edition from news feeds and saves it under data/.
// Runs every morning in GitHub Actions (see .github/workflows/daily.yml). Node 20+, no packages.
// With ANTHROPIC_API_KEY set, Claude picks the stories and writes the summaries.
// Without it, the script still works: it uses each feed's own short description.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");
const TZ = "Africa/Addis_Ababa";
const MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
const KEY = process.env.ANTHROPIC_API_KEY || "";
const FEEDS_OVERRIDE = process.env.FEEDS_FILE; // for testing: a JSON file {cat:[urls]}

// ---- Feeds: add or remove URLs freely; a feed that fails is skipped ----
export const FEEDS = {
  ai: [
    "https://techcrunch.com/category/artificial-intelligence/feed/",
    "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
    "https://venturebeat.com/category/ai/feed/",
  ],
  cyber: [
    "https://feeds.feedburner.com/TheHackersNews",
    "https://www.bleepingcomputer.com/feed/",
    "https://therecord.media/feed",
    "https://www.securityweek.com/feed/",
  ],
  world: [
    "https://feeds.bbci.co.uk/news/world/rss.xml",
    "https://www.aljazeera.com/xml/rss/all.xml",
    "https://feeds.npr.org/1004/rss.xml",
  ],
  ethiopia: [
    "https://addisstandard.com/feed/",
    "https://www.ethiopiaobserver.com/feed/",
    "https://borkena.com/feed/",
    "https://news.google.com/rss/search?q=Ethiopia&hl=en-US&gl=US&ceid=US:en",
  ],
  new: [
    "https://feeds.arstechnica.com/arstechnica/index",
    "https://www.sciencedaily.com/rss/top/technology.xml",
    "https://www.newscientist.com/feed/home/",
  ],
};
const CATS = ["ai", "cyber", "world", "ethiopia", "new"];

// ---- Dates in Ethiopia time ----
const ymd = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const TODAY = process.env.WAZI_DATE || ymd(new Date());
const parseYMD = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const addDays = (s, n) => { const d = parseYMD(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = (s) => parseYMD(s).getUTCDay(); // 0 = Sunday
function isoWeek(s) {
  const d = parseYMD(s); const day = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return `${d.getUTCFullYear()}-W${String(Math.ceil(((d - y0) / 864e5 + 1) / 7)).padStart(2, "0")}`;
}
const monthName = (s) => parseYMD(s).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
const rangeLabel = (a, b) => {
  const A = parseYMD(a), B = parseYMD(b);
  return A.getUTCMonth() === B.getUTCMonth()
    ? `${A.getUTCDate()}–${B.getUTCDate()} ${monthName(b)} ${B.getUTCFullYear()}`
    : `${A.getUTCDate()} ${monthName(a)} – ${B.getUTCDate()} ${monthName(b)} ${B.getUTCFullYear()}`;
};

// ---- Tiny RSS / Atom reader ----
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
export const clean = (s = "") => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
  .replace(/<[^>]+>/g, " ") // entities can decode into tags
  .replace(/\s+/g, " ").trim();
const tag = (xml, names) => {
  for (const n of names) {
    const m = xml.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, "i"));
    if (m && m[1].trim()) return m[1];
  }
  return "";
};
export function parseFeed(xml, feedUrl) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const chan = clean(tag(xml.replace(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi, ""), ["title"]));
  return blocks.map((b) => {
    let link = clean(tag(b, ["link"]));
    if (!/^https?:/i.test(link)) {
      const alt = b.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)/i) || b.match(/<link[^>]*href=["']([^"']+)/i);
      link = alt ? alt[1].replace(/&amp;/g, "&") : "";
    }
    if (!/^https?:/i.test(link)) { const g = clean(tag(b, ["guid", "id"])); if (/^https?:/i.test(g)) link = g; }
    const when = new Date(clean(tag(b, ["pubDate", "published", "updated", "dc:date"])));
    let source = clean(tag(b, ["source"])) || chan || new URL(feedUrl).hostname.replace(/^www\./, "");
    let title = clean(tag(b, ["title"]));
    const src = clean(tag(b, ["source"]));
    if (src && title.endsWith(" - " + src)) title = title.slice(0, -(src.length + 3)); // Google News adds " - Source"
    else if (feedUrl.includes("news.google.com")) { const i = title.lastIndexOf(" - "); if (i > 0) { source = title.slice(i + 3); title = title.slice(0, i); } }
    return {
      title,
      desc: clean(tag(b, ["description", "summary", "content:encoded", "content"])).slice(0, 600),
      url: link,
      source: source.replace(/\s*[-|–].*$/, "").slice(0, 60),
      time: isNaN(when) ? null : when.getTime(),
    };
  }).filter((x) => x.title && /^https?:/i.test(x.url));
}

async function fetchFeed(url) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": "WaziJournal/1.0 (personal news reader)", Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return parseFeed(await r.text(), url);
  } catch (e) { console.warn(`skip ${url}: ${e.message}`); return []; }
  finally { clearTimeout(t); }
}

// ---- Files ----
const readJSON = async (f, fallback) => { try { return JSON.parse(await fs.readFile(path.join(ROOT, f), "utf8")); } catch { return fallback; } };
const writeJSON = async (f, v) => { await fs.mkdir(path.dirname(path.join(ROOT, f)), { recursive: true }); await fs.writeFile(path.join(ROOT, f), JSON.stringify(v, null, 2) + "\n"); };

// ---- Claude (optional) ----
async function claude(prompt, maxTokens = 6000) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] }),
  });
  if (!r.ok) throw new Error(`Claude API ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  const text = (j.content || []).map((c) => c.text || "").join("");
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("Claude returned no JSON");
  return JSON.parse(m[0]);
}

const trim = (s, n) => (s.length <= n ? s : s.slice(0, s.lastIndexOf(" ", n)).replace(/[,;:.\s]+$/, "") + "…");
const asStory = (c, extra = {}) => ({ cat: c.cat, title: c.title, summary: trim(c.desc || c.title, 230), source: c.source, url: c.url, date: c.time ? ymd(new Date(c.time)) : TODAY, ...extra });

const RULES = `You write Wazi Journal, a public morning news brief read on phones by engineers and curious readers, with a focus on DevOps and security people. Write for any reader: no personal notes, no references to courses, labs or private projects. Only state what the item itself supports; if a detail is not in the item, leave it out.`;

async function buildEdition(cands) {
  const byId = new Map(cands.map((c) => [c.id, c]));
  if (KEY) {
    try {
      const out = await claude(`${RULES}
Below are today's candidate news items as JSON (id, cat, title, source, date, desc). Build today's edition.
- Pick 3–5 items per category (ai, cyber, world, ethiopia, new), 15–22 in total; skip duplicates, ads, opinion and minor items; stay neutral on politics.
- For each pick write a new "title" (max 12 words) and "summary" (1–2 short plain-English sentences) in your OWN words. Do not copy sentences; no quotes longer than 8 words. Only state what the item says.
- For every cyber pick add "why": one sentence "detection angle" telling a detection/DevOps engineer what to check or hunt for.
- Choose one "lead" (the most important pick, not repeated in "stories") and write "brief": exactly 3 one-sentence bullets summarising the day.
Return ONLY JSON: {"lead":{"id","title","summary","why"?},"brief":["","",""],"stories":[{"id","title","summary","why"?}]}
Use only ids from the list.

${JSON.stringify(cands.map(({ id, cat, title, source, time, desc }) => ({ id, cat, title, source, date: time ? ymd(new Date(time)) : "", desc: desc.slice(0, 300) })))}`);
      const fix = (p) => { const c = byId.get(p?.id); return c && asStory(c, { title: String(p.title || c.title).slice(0, 140), summary: String(p.summary || "").slice(0, 400) || trim(c.desc, 230), ...(p.why ? { why: String(p.why).slice(0, 300) } : {}) }); };
      const lead = fix(out.lead);
      const stories = (out.stories || []).map(fix).filter((s) => s && s.url !== lead?.url);
      if (lead && stories.length >= 8 && Array.isArray(out.brief) && out.brief.length) {
        return { date: TODAY, lead, brief: out.brief.slice(0, 3).map(String), stories, by: "claude" };
      }
      console.warn("Claude result too thin; using fallback");
    } catch (e) { console.warn(`Claude step failed, using fallback: ${e.message}`); }
  }
  // Fallback without AI: newest items per category, feed descriptions trimmed.
  const picks = CATS.flatMap((cat) => cands.filter((c) => c.cat === cat).slice(0, 4).map((c) => asStory(c)));
  const lead = picks.find((s) => s.cat === "cyber") || picks[0];
  const stories = picks.filter((s) => s !== lead);
  const brief = [lead, ...CATS.filter((c) => c !== lead.cat).map((c) => stories.find((s) => s.cat === c)).filter(Boolean)].slice(0, 3).map((s) => s.title);
  return { date: TODAY, lead, brief, stories, by: "feeds" };
}

async function buildDigest(kind, id, range, days) {
  const pool = days.flatMap((d) => [d.lead, ...d.stories]).filter(Boolean);
  if (!pool.length) return null;
  const items = pool.map((s, i) => ({ ...s, id: i }));
  if (KEY) {
    try {
      const out = await claude(`${RULES}
These are all stories from his news brief for the ${kind} ${range}. Pick the ${kind === "week" ? "8–12" : "12–16"} most important across categories (at least one per category when available, no duplicates of the same event) and write a 2–3 sentence "summary" of the ${kind}'s main themes in your own words.
Return ONLY JSON: {"summary":"","ids":[numbers]}
${JSON.stringify(items.map(({ id, cat, title, summary, date }) => ({ id, cat, title, summary, date })))}`, 2000);
      const picked = (out.ids || []).map((i) => items[i]).filter(Boolean).map(({ id: _, ...s }) => s);
      if (picked.length >= 5) return { id, range, summary: String(out.summary || ""), highlights: picked };
    } catch (e) { console.warn(`Claude ${kind} step failed, using fallback: ${e.message}`); }
  }
  const leads = days.map((d) => d.lead).filter(Boolean);
  const extra = CATS.map((c) => pool.find((s) => s.cat === c && !leads.includes(s))).filter(Boolean);
  return { id, range, summary: `The top story of each day from ${range}, plus one more per topic.`, highlights: [...leads, ...extra].slice(0, kind === "week" ? 12 : 16) };
}

async function main() {
  const index = await readJSON("data/index.json", { updated: TODAY, days: [], weeks: [], months: [] });
  if (index.days.some((d) => d.date === TODAY) && !process.env.WAZI_FORCE) { console.log(`Edition for ${TODAY} already exists.`); return; }

  // Collect fresh candidates, skipping anything shown in the last 3 days.
  const feeds = FEEDS_OVERRIDE ? JSON.parse(await fs.readFile(FEEDS_OVERRIDE, "utf8")) : FEEDS;
  const recent = new Set();
  for (const d of index.days.slice(-3)) { const f = await readJSON(d.file, null); f && [f.lead, ...f.stories].forEach((s) => s && recent.add(s.url)); }
  const cutoff = Date.now() - 48 * 3600e3;
  let id = 0; const cands = []; const seen = new Set();
  for (const cat of CATS) {
    const lists = await Promise.all((feeds[cat] || []).map(fetchFeed));
    const fresh = lists.map((l) => l.filter((x) => (x.time ?? Date.now()) >= cutoff).sort((a, b) => (b.time ?? 0) - (a.time ?? 0)));
    const mixed = []; // take items round-robin so one feed doesn't fill a category
    for (let i = 0; mixed.length < 14 && fresh.some((l) => l[i]); i++) fresh.forEach((l) => l[i] && mixed.push(l[i]));
    for (const x of mixed) {
      const k = x.title.toLowerCase().replace(/\W+/g, " ").trim();
      if (seen.has(x.url) || seen.has(k) || recent.has(x.url)) continue;
      seen.add(x.url); seen.add(k); cands.push({ ...x, cat, id: id++ });
    }
  }
  console.log(`Candidates: ${CATS.map((c) => `${c} ${cands.filter((x) => x.cat === c).length}`).join(", ")}`);
  if (cands.length < 5) {
    console.log("::warning::Too few news items found; no daily edition today (weekly/monthly highlights still run).");
  } else {
    const ed = await buildEdition(cands);
    const dayFile = `data/days/${TODAY}.json`;
    await writeJSON(dayFile, ed);
    index.days = index.days.filter((d) => d.date !== TODAY);
    index.days.push({ date: TODAY, file: dayFile, headline: ed.lead.title });
    index.days.sort((a, b) => a.date.localeCompare(b.date));
    index.updated = TODAY;
    console.log(`Wrote ${dayFile}: ${ed.stories.length + 1} stories (${ed.by}).`);
  }

  const load = async (from, to) => (await Promise.all(index.days.filter((d) => d.date >= from && d.date <= to).map((d) => readJSON(d.file, null)))).filter(Boolean);

  if (weekday(TODAY) === 0) { // Sunday: highlights of Monday–Sunday
    const from = addDays(TODAY, -6), wid = isoWeek(TODAY), range = rangeLabel(from, TODAY);
    const w = await buildDigest("week", wid, range, await load(from, TODAY));
    if (w) {
      await writeJSON(`data/weeks/${wid}.json`, w);
      index.weeks = index.weeks.filter((x) => x.id !== wid).concat({ id: wid, file: `data/weeks/${wid}.json`, range });
      console.log(`Wrote weekly highlights ${wid}.`);
    }
  }
  if (TODAY.endsWith("-01")) { // 1st: highlights of last month
    const last = addDays(TODAY, -1), mid = last.slice(0, 7), range = `${monthName(last)} ${last.slice(0, 4)}`;
    const m = await buildDigest("month", mid, range, await load(`${mid}-01`, last));
    if (m) {
      await writeJSON(`data/months/${mid}.json`, m);
      index.months = index.months.filter((x) => x.id !== mid).concat({ id: mid, file: `data/months/${mid}.json`, range });
      console.log(`Wrote monthly highlights ${mid}.`);
    }
  }
  await writeJSON("data/index.json", index);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
