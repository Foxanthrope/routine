import { device } from "@shared/device";
import { loadValues, type SettingsValues } from "@shared/settings";
import { generateXpm2 } from "@busy-app/busy-lib";
import manifest from "./appmeta/manifest.json";
import { ICONS } from "./icons";
import { LANGS, tr, DAYS, stepOf, type Lang } from "./texts";
import { pixClean, pixGrid, pixWidth } from "./pixfont";

/**
 * Routine: the morning and evening routine for children who can't read the time yet.
 *
 * The parents set the time to leave the house (or to switch the lights off) and the steps with their minutes:
 * breakfast 15, get dressed 10, teeth 3, shoes and coat 5... The bar works the plan out backwards from the deadline
 * and starts the routine by itself at the right time, on the right days.
 *
 * - BACK (the big screen): the step as a picture, its name, the minutes left as a bar that shrinks, and dots for the
 *   steps done and to come.
 * - FRONT: the picture, the minutes left and a bar that goes from green to yellow to red.
 * - The child presses START when the step is done: "Bravo!", a star if it was on time, and the next step.
 * - Done before the deadline? The rest is free time, counted down on the bar.
 *
 * The time comes from the bar's own clock and time zone (GET /api/time), checked every 10 minutes.
 */

const APP = manifest.id;
const STORE_KEY = "routine_state";
const MAX_STEPS = 8;
const MAX_NAME = 20; // characters of the first name (a long one slides)
const MIN = 60000;
const BRAVO_MS = 2500; // the "Bravo" screen after a step
const END_MS = 10 * MIN; // "Time to go" stays up 10 minutes after the deadline
const CONFIRM_MS = 3000; // BACK twice within 3 s stops a routine
const FLASH_MS = 10000; // the front flashes 10 s when a step's time is up
const TIME_CHECK_MS = 10 * MIN;

const WHITE = "#FFFFFFFF";
const DIM = "#9A9A9AFF";
const FAINT = "#5A5A5AFF";
const NONE = "#2A2A2AFF";
const GREEN = "#30D158FF";
const YELLOW = "#FFD60AFF";
const RED = "#FF453AFF";
const BLUE = "#64D2FFFF";
const GOLD = "#FFCC00FF";

type Kind = "morning" | "evening";
export interface Step {
  name: string;
  icon: string;
  min: number;
}
export interface Routine {
  kind: Kind;
  at: number; // minutes after midnight: leave the house, or lights out
  days: number[]; // 0 = Sunday
  steps: Step[];
}
/** A routine running today (kept across a restart). */
export interface Run {
  kind: Kind;
  day: number; // local day number (days since 1970)
  deadline: number; // local ms
  done: number[]; // per step: 0 to do, 1 done on time (a star), 2 done late, 3 skipped
  cur: number;
  began: number; // local ms: when the current step began (its own timer starts there)
  stopped: boolean;
  finishedAt: number; // local ms, 0 while steps remain
}

const state = {
  lang: "en" as Lang,
  child: "",
  flash: true,
  routines: [] as Routine[],
  off: NaN, // the bar's offset from UTC, minutes (NaN until known)
  run: null as Run | null,
  week: {} as Record<string, number>, // local day -> stars
  view: "main" as "main" | "plan",
  preview: 0, // idle: which routine the wheel shows
  bravoUntil: 0, // ms (real)
  bravoStar: false,
  slideFrom: 0, // ms (real): when a long first name started sliding
  confirmUntil: 0,
  flashUntil: 0,
  lastLeft: Infinity, // minutes left on the step at the last tick: the front flashes when it crosses 0
  blink: false,
};
const t = (key: string) => tr(key, state.lang);

// --- Text helpers ------------------------------------------------------------------------------------------------------
const ACCENTS: Record<string, string> = {
  à: "a", â: "a", ä: "a", á: "a", ã: "a", å: "a", ç: "c", é: "e", è: "e", ê: "e", ë: "e", í: "i", ì: "i", î: "i", ï: "i", ñ: "n", ó: "o", ò: "o", ô: "o", ö: "o", õ: "o", ú: "u", ù: "u", û: "u", ü: "u", ý: "y", ÿ: "y", ß: "ss", œ: "oe", æ: "ae",
};
/** ASCII for the bar's fonts: settings may hold accents. */
export function ascii(s: string, max: number): string {
  let out = "";
  for (const ch of s) {
    const low = ch.toLowerCase();
    const rep = ACCENTS[low];
    if (rep) out += ch === low ? rep : rep.toUpperCase();
    else if (ch >= " " && ch <= "~") out += ch;
    else if (ch === "’" || ch === "‘") out += "'";
  }
  out = out.replace(/\s+/g, " ").trim();
  return out.length > max ? out.slice(0, max).trim() : out;
}
/** About how many pixels a text takes (the bar's fonts are proportional): errs on the wide side. */
export function pxWidth(s: string, font: string): number {
  if (font === "tiny") return s.length * 4;
  const k = font === "small" ? 1 : font === "large" ? 1.55 : font === "bold" ? 1.5 : 1.4;
  let w = 0;
  for (const ch of s) {
    if (ch === "M" || ch === "W" || ch === "m" || ch === "w") w += 6.5;
    else if ("iljI.,:;!'|".includes(ch)) w += 2.5;
    else if (ch === " ") w += 3;
    else if (ch >= "A" && ch <= "Z") w += 5.5;
    else if (ch >= "0" && ch <= "9") w += 5;
    else w += 4.5;
  }
  return Math.ceil(w * k);
}
const pad = (n: number) => String(n).padStart(2, "0");

// --- Time: the bar's local time --------------------------------------------------------------------------------------
/** "2026-11-30T17:34:12+01:00" -> 60. Null when it doesn't read. */
export function offsetOf(stamp: unknown): number | null {
  if (typeof stamp !== "string") return null;
  const m = /(Z|([+-])(\d\d):?(\d\d))$/.exec(stamp.trim());
  if (!m) return null;
  return m[1] === "Z" ? 0 : (m[2] === "-" ? -1 : 1) * (Number(m[3]) * 60 + Number(m[4]));
}
/** Local time in ms (as if UTC): Date.now() moved by the bar's time zone. */
function localNow(): number {
  const off = isNaN(state.off) ? -new Date().getTimezoneOffset() : state.off;
  return Date.now() + off * MIN;
}
const dayOf = (local: number) => Math.floor(local / 86400000);
const weekday = (day: number) => (((day + 4) % 7) + 7) % 7; // 1 Jan 1970 was a Thursday
/** "07:23" from local ms. */
export function hm(local: number): string {
  const m = Math.floor((((local % 86400000) + 86400000) % 86400000) / MIN);
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

// --- Settings ----------------------------------------------------------------------------------------------------------
/** "08:00", "8:05", "8h", "8h05", "0805", "8.05", "20h30" -> minutes after midnight. Null when it isn't a time. */
export function parseTime(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase().replace(/\s+/g, "");
  let m = /^(\d{1,2})(?:[:h.](\d{2})?)?$/.exec(s);
  if (!m) {
    m = /^(\d{2})(\d{2})$/.exec(s);
    if (!m) return null;
  }
  const h = Number(m[1]), mi = Number(m[2] || 0);
  return h < 24 && mi < 60 ? h * 60 + mi : null;
}
/** Minutes as people write them: "15", "15 min", "1h", "1h30", "2.5", "90s"... Null when it isn't one. */
export function parseMinutes(raw: string): number | null {
  const d = raw.trim().toLowerCase().replace(",", ".");
  let m: RegExpExecArray | null;
  if ((m = /^(\d+)\s*h\s*(\d{1,2})?\s*(?:m|min|mins)?$/.exec(d))) return Number(m[1]) * 60 + Number(m[2] || 0);
  if ((m = /^(\d*\.?\d+)\s*(?:m|mn|min|mins|minutes?|minuten?|minutos?|minuti)?$/.exec(d))) return Number(m[1]);
  if ((m = /^(\d+)\s*(?:s|sec|secs|seconds?)$/.exec(d))) return Number(m[1]) / 60;
  return null;
}
/** "Breakfast | 15" (or "Breakfast 15") -> the step in the bar's language, with its pictogram. No minutes: 5. */
export function parseStep(raw: unknown, lang: Lang): Step | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let namePart = raw, minPart = "";
  const bar = raw.indexOf("|");
  if (bar >= 0) {
    namePart = raw.slice(0, bar);
    minPart = raw.slice(bar + 1);
  } else {
    const words = raw.trim().split(/\s+/);
    for (let i = 1; i < words.length; i++) {
      const v = parseMinutes(words.slice(i).join(" "));
      if (v !== null && v > 0 && v <= 180) {
        namePart = words.slice(0, i).join(" ");
        minPart = words.slice(i).join(" ");
        break;
      }
    }
  }
  const name = ascii(namePart, 24);
  if (!name) return null;
  const v = minPart ? parseMinutes(minPart) : null;
  const min = v === null || !(v > 0) ? 5 : Math.min(120, Math.max(1, Math.round(v)));
  const s = stepOf(name, lang);
  return { name: ascii(s.name, 24), icon: s.icon, min };
}
const DAY_SETS: Record<string, number[]> = {
  weekdays: [1, 2, 3, 4, 5],
  no_wed: [1, 2, 4, 5],
  everyday: [0, 1, 2, 3, 4, 5, 6],
  school_nights: [0, 1, 2, 3, 4],
  weekend: [0, 6],
  off: [],
};

function applySettings(v: SettingsValues | null): void {
  if (!v) v = {};
  if (typeof v.language === "string" && (LANGS as readonly string[]).includes(v.language)) state.lang = v.language as Lang;
  // the bar's fonts have no accents: the first name is drawn with the app's own pixel font (Léa stays Léa)
  if (typeof v.child === "string") state.child = pixClean(v.child, MAX_NAME);
  if (typeof v.flash === "boolean") state.flash = v.flash;
  const list: Routine[] = [];
  const read = (kind: Kind, daysKey: string, atKey: string, groupKey: string, defAt: number, defDays: string, prefix: string) => {
    const days = DAY_SETS[typeof v![daysKey] === "string" && DAY_SETS[v![daysKey] as string] ? (v![daysKey] as string) : defDays];
    const at = parseTime(v![atKey]) ?? defAt;
    const g = (v![groupKey] && typeof v![groupKey] === "object" ? v![groupKey] : {}) as Record<string, unknown>;
    const steps: Step[] = [];
    for (let i = 1; i <= MAX_STEPS; i++) {
      const s = parseStep(g[prefix + i], state.lang);
      if (s) steps.push(s);
    }
    list.push({ kind, at, days, steps });
  };
  read("morning", "morning_days", "morning_at", "morning", 8 * 60, "weekdays", "m");
  read("evening", "evening_days", "evening_at", "evening", 20 * 60, "everyday", "e");
  state.routines = list;
}

// --- The plan ----------------------------------------------------------------------------------------------------------
const total = (r: Routine) => r.steps.reduce((a, s) => a + s.min, 0);
const routineOf = (kind: Kind) => state.routines.find((r) => r.kind === kind) || null;
const usable = (r: Routine) => r.steps.length > 0 && r.days.length > 0;
/** The deadline of a routine on a day (local ms). */
const deadlineOn = (r: Routine, day: number) => day * 86400000 + r.at * MIN;
/** When step i must be done to keep to the plan (local ms): the deadline minus the steps after it. */
export function stepEnd(r: Routine, deadline: number, i: number): number {
  let after = 0;
  for (let j = i + 1; j < r.steps.length; j++) after += r.steps[j].min;
  return deadline - after * MIN;
}
/** The next start of each routine from now: { r, day, start, deadline }, soonest first. */
export function upcoming(now = localNow()): Array<{ r: Routine; day: number; start: number; deadline: number }> {
  const out: Array<{ r: Routine; day: number; start: number; deadline: number }> = [];
  const today = dayOf(now);
  for (const r of state.routines) {
    if (!usable(r)) continue;
    for (let d = today; d < today + 8; d++) {
      if (!r.days.includes(weekday(d))) continue;
      // today's routine already done or stopped: the next one is another day
      const run = state.run;
      if (run && run.kind === r.kind && run.day === d && (run.stopped || run.finishedAt)) continue;
      const deadline = deadlineOn(r, d);
      if (deadline <= now) continue;
      out.push({ r, day: d, start: deadline - total(r) * MIN, deadline });
      break;
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

function newRun(r: Routine, day: number): Run {
  return { kind: r.kind, day, deadline: deadlineOn(r, day), done: r.steps.map(() => 0), cur: 0, began: localNow(), stopped: false, finishedAt: 0 };
}
/**
 * When the current step's time is up (local ms): its own minutes from when it began, or the plan's time for it if
 * that comes first (running late). A child who starts early sees "5 min" for a 5-minute step, not the hour to go.
 */
export function curEnd(run: Run, r: Routine): number {
  const step = r.steps[run.cur];
  const plan = stepEnd(r, run.deadline, run.cur);
  return isFinite(run.began) ? Math.min(plan, run.began + step.min * MIN) : plan;
}
const runRoutine = () => (state.run ? routineOf(state.run.kind) : null);
/** A routine is on screen: running, or just finished and showing "Time to go" until 10 minutes after the deadline. */
export function live(now = localNow()): boolean {
  const r = state.run;
  return !!r && !r.stopped && dayOf(now) <= r.day + 1 && dayOf(now) >= r.day - 1 && now < r.deadline + END_MS && !!runRoutine();
}
/** Starts a routine by itself when its time comes (on its days), unless one is already on. */
function autoStart(): void {
  const now = localNow();
  if (live(now)) return;
  for (const u of upcoming(now)) {
    if (now >= u.start && now < u.deadline) {
      // a routine stopped (or done) today stays so; a new one starts
      if (state.run && state.run.kind === u.r.kind && state.run.day === u.day) return;
      state.run = newRun(u.r, u.day);
      state.view = "main";
      state.lastLeft = Infinity;
      save();
      return;
    }
  }
}
/** Stars of the running routine. */
const starsOf = (run: Run) => run.done.filter((d) => d === 1).length;

function addStar(day: number, n: number): void {
  const k = String(day);
  state.week[k] = Math.max(0, (state.week[k] || 0) + n);
  // keep two weeks
  for (const key of Object.keys(state.week)) if (Number(key) < day - 14) delete state.week[key];
}

/** The child pressed START: this step is done. */
function stepDone(): void {
  const run = state.run, r = runRoutine();
  if (!run || !r || run.finishedAt) return;
  const now = localNow();
  const onTime = now <= stepEnd(r, run.deadline, run.cur) + 30000; // half a minute of grace
  run.done[run.cur] = onTime ? 1 : 2;
  if (onTime) addStar(run.day, 1);
  // a long first name slides by: "Bravo" stays until it has been read once
  state.slideFrom = Date.now();
  const over = (choices: [string, number][], maxW: number) => { const p = namePick(choices, maxW); return pixWidth(p[0]) * p[1] - maxW; };
  const slide = state.child ? Math.max(slideTime(over(bravoFront(), 53)), slideTime(over(bravoBack(), 104))) : 0;
  state.bravoUntil = Date.now() + Math.max(BRAVO_MS, slide);
  state.bravoStar = onTime;
  nextStep(run, r, now);
}
function nextStep(run: Run, r: Routine, now: number): void {
  const next = run.done.findIndex((d) => d === 0);
  if (next < 0) {
    run.finishedAt = now;
    run.cur = r.steps.length - 1;
  } else run.cur = next;
  run.began = now;
  state.lastLeft = Infinity;
  state.flashUntil = 0;
  save();
}
/** The wheel in a routine: back one step (undo), or skip this one (no star). */
function moveStep(d: number): void {
  const run = state.run, r = runRoutine();
  if (!run || !r) return;
  if (d < 0) {
    // undo: the step before the current one (or the last when all are done) goes back to "to do"
    const i = run.finishedAt ? r.steps.length - 1 : run.cur - 1;
    if (i < 0) return;
    if (run.done[i] === 1) addStar(run.day, -1);
    run.done[i] = 0;
    run.cur = i;
    run.began = localNow();
    run.finishedAt = 0;
    state.lastLeft = Infinity;
    save();
  } else if (!run.finishedAt) {
    run.done[run.cur] = 3;
    nextStep(run, r, localNow());
  }
}

// --- Storage -----------------------------------------------------------------------------------------------------------
function save(): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ run: state.run, week: state.week }));
  } catch {
    // nothing to do: only today's progress would be lost
  }
}
function restore(): void {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const d = JSON.parse(raw) as { run?: Run | null; week?: Record<string, number> };
    if (d.week && typeof d.week === "object") {
      const keys = Object.keys(d.week).filter((k) => /^\d+$/.test(k) && typeof d.week![k] === "number" && isFinite(d.week![k]));
      const last = Math.max(0, ...keys.map(Number));
      // whole stars, at most a day's worth, two weeks kept
      for (const k of keys) if (Number(k) >= last - 14) state.week[k] = Math.min(2 * MAX_STEPS, Math.max(0, Math.round(d.week[k])));
    }
    const r = d.run;
    const num = (x: unknown) => typeof x === "number" && isFinite(x);
    if (r && (r.kind === "morning" || r.kind === "evening") && Array.isArray(r.done) && r.done.length <= MAX_STEPS && num(r.deadline) && Number.isInteger(r.day) && Number.isInteger(r.cur)) {
      state.run = { kind: r.kind, day: r.day, deadline: r.deadline, done: r.done.map((x) => (x === 1 || x === 2 || x === 3 ? x : 0)), cur: r.cur, began: num(r.began) ? r.began : NaN, stopped: !!r.stopped, finishedAt: num(r.finishedAt) && r.finishedAt > 0 ? r.finishedAt : 0 };
    }
  } catch {
    // a broken record: start fresh
  }
}
/** The settings may have changed since the run was saved (fewer steps): make it fit, or drop it. */
function fitRun(): void {
  const run = state.run, r = runRoutine();
  if (!run) return;
  if (!r || !usable(r) || deadlineOn(r, run.day) !== run.deadline) {
    if (!run.finishedAt) state.run = null; // the plan changed: start again next time
    return;
  }
  // a run for a later day (the clock was set back): not today's
  if (run.day > dayOf(localNow()) + 1) {
    state.run = null;
    return;
  }
  run.done = r.steps.map((_s, i) => run.done[i] || 0);
  if (!isFinite(run.began)) run.began = localNow(); // an old save: the step's own timer starts now
  // the week counts at least the stars of this run
  const k = String(run.day);
  state.week[k] = Math.max(state.week[k] || 0, starsOf(run));
  const next = run.done.findIndex((x) => x === 0);
  if (next < 0 && !run.finishedAt) run.finishedAt = localNow(); // every step was already done
  if (next >= 0 && run.finishedAt) run.finishedAt = 0; // a new step was added: it is to do
  if (!Number.isInteger(run.cur) || run.cur >= r.steps.length || run.cur < 0 || (next >= 0 && run.done[run.cur] !== 0)) run.cur = next >= 0 ? next : r.steps.length - 1;
}

// --- Drawing -----------------------------------------------------------------------------------------------------------
type El = Record<string, unknown> & { id: string };
const CX = 74; // the back's centre (the status bar takes the right 12 px)

function text(id: string, s: string, font: string, color: string, x: number, y: number, align = "top_left", room = 0, display = "front"): El {
  const e: El = { id, type: "text", text: s || " ", font, color, x, y, align, display };
  if (room > 0 && pxWidth(e.text as string, font) > room) {
    // too long for its room: it scrolls, slowly, after a pause to read the start
    e.width = room;
    e.scroll_rate = 600;
    e.scroll_start_delay = 1500;
    e.scroll_repeat_delay = 2000;
    if (align === "top_mid") e.x = x - Math.floor(room / 2);
    else if (align === "top_right") e.x = x - room;
    e.align = "top_left";
  }
  return e;
}
const rect = (id: string, x: number, y: number, w: number, h: number, color: string, display = "front"): El => ({
  id, type: "rectangle", x, y, width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)), fill: "solid", fill_colors: [color], border_width: 0, display,
});
const img = (id: string, data: string, x: number, y: number, display = "front"): El => ({ id, type: "xpmbitmap", data, x, y, align: "top_left", display });

const xpmCache: Record<string, string> = {};
/** The pictures are kept to draw them again quickly; a cap keeps the memory small (the bar has 192 KiB). */
function trimCache(): void {
  const keys = Object.keys(xpmCache);
  if (keys.length >= 48) for (const k of keys) delete xpmCache[k];
}
// A first name too long for its room slides by: a pause on its start, 2 pixels every 100 ms, a pause on its end.
const SLIDE_WAIT = 800, SLIDE_STEP = 100, SLIDE_END = 1200;
/** How long one slide takes for a line `over` pixels too wide. */
const slideTime = (over: number) => (over > 0 ? SLIDE_WAIT + Math.ceil(over / 2) * SLIDE_STEP + SLIDE_END : 0);
let sliding = false; // a line slides on the screen being drawn: redraw often
const nameGrids: Record<string, string[]> = {};
/** The first choice [text, scale] that fits in maxW pixels, else the last one (it will slide). */
function namePick(choices: [string, number][], maxW: number): [string, number] {
  for (const c of choices) if (pixWidth(c[0]) * c[1] <= maxW) return c;
  return choices[choices.length - 1];
}
/** The whole line in the pixel font (the top row dropped when no capital carries an accent). */
function nameGrid(text: string, scale: number): string[] {
  const key = `${text}.${scale}`;
  if (!nameGrids[key]) {
    if (Object.keys(nameGrids).length >= 8) for (const k in nameGrids) delete nameGrids[k];
    let grid = pixGrid(text, scale);
    if (grid.length && grid.slice(0, scale).every((r) => !r.includes("#"))) grid = grid.slice(scale);
    nameGrids[key] = grid;
  }
  return nameGrids[key];
}
/**
 * A line with the child's first name, in the app's pixel font: the first choice [text, scale] that fits in maxW pixels,
 * else the last one, sliding. Gives the picture and the row of its lowest pixel.
 */
function nameImg(id: string, choices: [string, number][], x: number, y: number, maxW: number, color: string, display = "front"): { el: El; bottom: number } | null {
  const pick = namePick(choices, maxW);
  const full = nameGrid(pick[0], pick[1]);
  if (!full.length) return null;
  let bottom = -1;
  full.forEach((r, i) => { if (r.includes("#")) bottom = i; });
  const over = full[0].length - maxW;
  let grid = full;
  if (over > 0) {
    // where the slide is: it starts again after each pass
    const t = Math.max(0, Date.now() - state.slideFrom) % slideTime(over);
    const off = t < SLIDE_WAIT ? 0 : Math.min(over, Math.floor((t - SLIDE_WAIT) / SLIDE_STEP) * 2);
    grid = full.map((r) => r.slice(off, off + maxW));
    sliding = true;
    return { el: img(id, generateXpm2({ palette: { "#": color.slice(0, 7), ".": "none" }, grid }), x, y, display), bottom: y + bottom };
  }
  const key = `n:${pick[0]}.${pick[1]}.${color}`;
  if (!xpmCache[key]) {
    trimCache();
    xpmCache[key] = generateXpm2({ palette: { "#": color.slice(0, 7), ".": "none" }, grid });
  }
  return { el: img(id, xpmCache[key], x, y, display), bottom: y + bottom };
}
/** The "Bravo" lines (front, back) with the name. */
const bravoFront = (): [string, number][] => [[`${t("bravo")} ${state.child}!`, 1], [`${state.child}!`, 1]];
const bravoBack = (): [string, number][] => {
  const line = `${t("bravo")} ${state.child}!`;
  return [[line, 2], [`${state.child}!`, 2], [line, 1], [`${state.child}!`, 1]];
};
/** A pictogram at a scale (1 or 2), in a colour. */
function picto(name: string, scale: number, color: string): string {
  const key = `${name}.${scale}.${color}`;
  if (!xpmCache[key]) {
    trimCache();
    const g = ICONS[name] || ICONS.star;
    const grid: string[] = [];
    for (const row of g) {
      let line = "";
      for (const ch of row) line += ch.repeat(scale);
      for (let k = 0; k < scale; k++) grid.push(line);
    }
    xpmCache[key] = generateXpm2({ palette: { "#": color.slice(0, 7), ".": "none" }, grid });
  }
  return xpmCache[key];
}
const plural = (n: number) => `${n} ${t(n === 1 ? "star1" : "stars")}`;
const minLeft = (ms: number) => Math.max(0, Math.ceil(ms / MIN));
/** The colour of the time left: green, then yellow under half, red under a fifth or late. */
const timeColor = (left: number, full: number) => (left <= 0 || left < full * 0.2 ? RED : left < full * 0.5 ? YELLOW : GREEN);

function frontEls(): El[] {
  const els: El[] = [];
  const now = localNow();
  const r = runRoutine();
  if (live(now) && r && state.run) {
    const run = state.run;
    if (Date.now() < state.bravoUntil) {
      els.push(img("f_icon", picto("star", 1, state.bravoStar ? GOLD : DIM), 0, 0));
      const nm = state.child ? nameImg("f_name", bravoFront(), 19, 0, 53, WHITE) : null;
      if (nm) els.push(nm.el);
      else els.push(text("f_t", `${t("bravo")}!`, "small", WHITE, 19, 0, "top_left", 53));
      els.push(text("f_s", state.bravoStar ? `+1 ${t("star1")}` : t("next"), "tiny", state.bravoStar ? GOLD : DIM, 19, nm && nm.bottom >= 10 ? 11 : 10, "top_left", 53));
      return els;
    }
    if (run.finishedAt) {
      const ended = now >= run.deadline;
      els.push(img("f_icon", picto(ended ? (run.kind === "morning" ? "shoes" : "bed") : "star", 1, GOLD), 0, 0));
      els.push(text("f_t", ended ? t(run.kind === "morning" ? "go" : "night") : t("free"), "small", WHITE, 19, 0, "top_left", 53));
      if (!ended) {
        const left = run.deadline - now;
        els.push(text("f_s", `${minLeft(left)} ${t("min")}`, "tiny", GREEN, 19, 10, "top_left", 53));
      } else els.push(text("f_s", plural(starsOf(run)), "tiny", GOLD, 19, 10, "top_left", 53));
      return els;
    }
    const step = r.steps[run.cur];
    const end = curEnd(run, r);
    const left = end - now;
    const full = step.min * MIN;
    const color = timeColor(left, full);
    const flashing = Date.now() < state.flashUntil && state.blink;
    els.push(img("f_icon", picto(step.icon, 1, flashing ? WHITE : color), 0, 0));
    els.push(text("f_t", left > 0 ? `${minLeft(left)} ${t("min")}` : t("hurry"), "small", flashing ? WHITE : color, 19, 0, "top_left", 53));
    // the bar shrinks over the step's minutes (full while there is more time than the step needs)
    const w = Math.round(53 * Math.max(0, Math.min(1, left / full)));
    // the time left and the time gone side by side, never on top of each other (the bar would not always win)
    if (w > 0) els.push(rect("f_bar", 19, 12, w, 3, color));
    if (w < 53) els.push(rect("f_bg", 19 + w, 12, 53 - w, 3, NONE));
    return els;
  }
  // idle: the time and what comes next
  els.push(text("f_t", hm(now), "small", WHITE, 0, 0));
  const u = upcoming(now)[0];
  if (u) {
    els.push(img("f_icon", picto(u.r.kind === "morning" ? "wake" : "bed", 1, u.r.kind === "morning" ? YELLOW : BLUE), 56, 0));
    els.push(text("f_s", `${t(u.r.kind)} ${dayOf(u.start) === dayOf(now) ? "" : t("tomorrow") + " "}${hm(u.start)}`, "tiny", DIM, 0, 10, "top_left", 54));
  } else els.push(text("f_s", t("none"), "tiny", DIM, 0, 10, "top_left", 72));
  return els;
}

function backEls(): El[] {
  const els: El[] = [];
  const B = "back";
  const now = localNow();
  const r = runRoutine();
  if (state.view === "plan") return planEls(now);
  if (live(now) && r && state.run) {
    const run = state.run;
    if (Date.now() < state.confirmUntil) {
      els.push(text("b_t", t("back_again"), "small", WHITE, CX, 34, "top_mid", 144, B));
      return els;
    }
    if (Date.now() < state.bravoUntil) {
      els.push(img("b_icon", picto("star", 2, state.bravoStar ? WHITE : FAINT), 4, 8, B));
      const pick = state.child ? namePick(bravoBack(), 104) : null;
      const big = pick ? nameImg("b_name", bravoBack(), 42, pick[1] === 2 ? 6 : 12, 104, WHITE, B) : null;
      if (big) {
        els.push(big.el);
      } else els.push(text("b_t", `${t("bravo")}!`, "bold", WHITE, 42, 10, "top_left", 104, B));
      els.push(text("b_s", state.bravoStar ? `+1 ${t("star1")}` : "", "small", WHITE, 42, big ? 30 : 28, "top_left", 104, B));
      const nx = run.finishedAt ? "" : `${t("next")}: ${r.steps[run.cur].name}`;
      els.push(text("b_n", nx, "small", DIM, 2, 52, "top_left", 144, B));
      dots(els, r, run, 68);
      return els;
    }
    if (run.finishedAt) {
      const ended = now >= run.deadline;
      els.push(img("b_icon", picto(ended ? (run.kind === "morning" ? "shoes" : "bed") : "star", 2, WHITE), 4, 6, B));
      els.push(text("b_t", ended ? t(run.kind === "morning" ? "go" : "night") : t("all_done"), "bold", WHITE, 42, 6, "top_left", 104, B));
      if (!ended) {
        els.push(text("b_s", t("free"), "small", DIM, 42, 22, "top_left", 104, B));
        els.push(text("b_big", `${minLeft(run.deadline - now)} ${t("min")}`, "large", WHITE, 42, 32, "top_left", 104, B));
      } else if (state.child) {
        const nm = nameImg("b_name", [[state.child, 1]], 42, 22, 104, DIM, B);
        if (nm) els.push(nm.el);
      }
      els.push(text("b_st", plural(starsOf(run)), "small", WHITE, 2, 56, "top_left", 144, B));
      dots(els, r, run, 70);
      return els;
    }
    const step = r.steps[run.cur];
    const end = curEnd(run, r);
    const left = end - now;
    const full = step.min * MIN;
    els.push(img("b_icon", picto(step.icon, 2, WHITE), 4, 4, B));
    els.push(text("b_t", step.name, "bold", WHITE, 42, 2, "top_left", 104, B));
    els.push(text("b_big", left > 0 ? `${minLeft(left)} ${t("min")}` : t("hurry"), "large", WHITE, 42, 18, "top_left", 104, B));
    const last = run.done.filter((d) => d === 0).length === 1;
    const nextI = run.done.findIndex((d, i) => d === 0 && i > run.cur);
    els.push(text("b_n", last ? t("last") : nextI >= 0 ? `${t("next")}: ${r.steps[nextI].name}` : "", "tiny", DIM, 42, 34, "top_left", 104, B));
    // the time left on this step: a wide bar that shrinks
    const w = Math.round(144 * Math.max(0, Math.min(1, left / full)));
    if (w > 0) els.push(rect("b_bar", 2, 44, w, 8, left < full * 0.2 ? DIM : WHITE, B));
    if (w < 144) els.push(rect("b_bg", 2 + w, 44, 144 - w, 8, "#3A3A3AFF", B));
    dots(els, r, run, 58);
    const deadline = `${t(run.kind === "morning" ? "leave_at" : "bed_at")} ${hm(run.deadline)}`;
    els.push(text("b_d", deadline, "tiny", DIM, 2, 70, "top_left", 96, B));
    els.push(text("b_st", `${starsOf(run)}`, "small", WHITE, 134, 68, "top_right", 0, B));
    els.push(img("b_sti", miniStar(), 137, 69, B));
    return els;
  }
  // idle: the next routine, the time, the week's stars
  const ups = upcoming(now);
  if (!ups.length) {
    els.push(img("b_icon", picto("star", 2, FAINT), 4, 4, B));
    els.push(text("b_t", t("none"), "bold", WHITE, 42, 6, "top_left", 104, B));
    els.push(text("b_s", t("none_hint"), "tiny", DIM, 42, 24, "top_left", 104, B));
    els.push(text("b_big", hm(now), "large", WHITE, 2, 46, "top_left", 0, B));
    return els;
  }
  const u = ups[state.preview % ups.length];
  els.push(img("b_icon", picto(u.r.kind === "morning" ? "wake" : "bed", 2, WHITE), 4, 4, B));
  els.push(text("b_t", t(u.r.kind), "bold", WHITE, 42, 2, "top_left", 104, B));
  const sameDay = dayOf(u.start) === dayOf(now);
  els.push(text("b_s", `${t("starts")} ${hm(u.start)}${sameDay ? "" : " (" + t("tomorrow") + ")"}`, "tiny", DIM, 42, 18, "top_left", 104, B));
  els.push(text("b_s2", `${t(u.r.kind === "morning" ? "leave_at" : "bed_at")} ${hm(u.deadline)}`, "tiny", DIM, 42, 27, "top_left", 104, B));
  els.push(text("b_big", hm(now), "large", WHITE, 2, 42, "top_left", 0, B));
  // the week: a column per day with its stars
  const today = dayOf(now);
  for (let k = 0; k < 7; k++) {
    const d = today - 6 + k;
    const x = 62 + k * 12;
    const n = state.week[String(d)] || 0;
    els.push(text(`b_wd${k}`, DAYS[state.lang][weekday(d)], "tiny", d === today ? WHITE : FAINT, x, 42, "top_left", 0, B));
    els.push(text(`b_wn${k}`, String(n), "tiny", n > 0 ? WHITE : FAINT, x, 52, "top_left", 0, B));
  }
  els.push(text("b_h", ups.length > 1 ? `${t("start_now")}  OK: ${t("plan")}` : `${t("start_now")}`, "tiny", FAINT, 2, 70, "top_left", 144, B));
  return els;
}
let miniStarXpm = "";
function miniStar(): string {
  if (!miniStarXpm) miniStarXpm = generateXpm2({ palette: { "#": "#FFFFFF", ".": "none" }, grid: ["...#...", "...#...", "#######", ".#####.", "..###..", ".##.##.", "#.....#"] });
  return miniStarXpm;
}
/** A dot per step: done, skipped, the current one, to do. */
function dots(els: El[], r: Routine, run: Run, y: number): void {
  const n = r.steps.length;
  const gap = Math.min(16, Math.floor(144 / n));
  const x0 = 2 + Math.floor((144 - gap * n) / 2);
  for (let i = 0; i < n; i++) {
    const d = run.done[i];
    const cur = i === run.cur && !run.finishedAt;
    const size = cur ? 8 : 6;
    const x = x0 + i * gap + Math.floor((gap - size) / 2);
    const color = d === 1 ? WHITE : d === 2 ? DIM : d === 3 ? "#3A3A3AFF" : cur ? WHITE : "#3A3A3AFF";
    els.push(rect(`b_dot${i}`, x, y + (cur ? 0 : 1), size, size, cur && state.blink && d === 0 ? DIM : color, "back"));
  }
}
/** The plan: each step with the time it should be done by. */
function planEls(now: number): El[] {
  const els: El[] = [];
  const B = "back";
  const run = live(now) ? state.run : null;
  const ups = upcoming(now);
  const r = run ? runRoutine() : ups.length ? ups[state.preview % ups.length].r : null;
  if (!r) {
    els.push(text("b_t", t("none"), "small", WHITE, CX, 30, "top_mid", 144, B));
    return els;
  }
  const deadline = run ? run.deadline : ups[state.preview % ups.length].deadline;
  els.push(text("b_t", `${t("plan")}: ${t(r.kind)}`, "small", WHITE, 2, 0, "top_left", 144, B));
  r.steps.slice(0, MAX_STEPS).forEach((s, i) => {
    const y = 11 + i * 8;
    const start = stepEnd(r, deadline, i) - s.min * MIN;
    const d = run ? run.done[i] : 0;
    const mark = d === 1 ? "*" : d === 2 ? "+" : d === 3 ? "-" : run && i === run.cur ? ">" : " ";
    els.push(text(`b_p${i}`, `${mark} ${hm(start)} ${s.name}`, "tiny", d ? FAINT : WHITE, 2, y, "top_left", 120, B));
    els.push(text(`b_m${i}`, `${s.min}`, "tiny", DIM, 146, y, "top_right", 0, B));
  });
  if (r.steps.length < MAX_STEPS) els.push(text("b_e", `${hm(deadline)} ${t(r.kind === "morning" ? "go" : "night")}`, "tiny", DIM, 2, 11 + r.steps.length * 8, "top_left", 144, B));
  return els;
}

// --- Display loop ------------------------------------------------------------------------------------------------------
const shown: Record<string, string> = {};
let drawing = false;
let again = false;
let stopped = false;
let ready = false;

function report(e: unknown): void {
  console.error(String((e as { message?: string })?.message ?? e));
}
async function flush(): Promise<void> {
  if (drawing) {
    again = true;
    return;
  }
  drawing = true;
  try {
    do {
      again = false;
      sliding = false;
      const els = [...frontEls(), ...backEls()];
      animate(sliding);
      const ids: Record<string, true> = {};
      const changed: El[] = [];
      for (const e of els) {
        ids[e.id] = true;
        const key = JSON.stringify(e);
        if (shown[e.id] !== key) changed.push(e);
      }
      const gone = Object.keys(shown).filter((id) => !ids[id]);
      for (const e of changed) if (shown[e.id] && JSON.parse(shown[e.id]).type !== e.type) gone.push(e.id);
      if (gone.length) {
        await device.DisplayClear({ application_name: APP, element_ids: gone } as never);
        for (const id of gone) delete shown[id];
      }
      if (stopped) return;
      if (changed.length) {
        await device.DisplayDraw({ application_name: APP, priority: 50, elements: changed as never });
        for (const e of changed) shown[e.id] = JSON.stringify(e);
      }
    } while (again && !stopped);
  } catch (e) {
    report(e);
    for (const k in shown) delete shown[k];
  } finally {
    drawing = false;
  }
}
let animTimer: ReturnType<typeof setInterval> | undefined;
/** A sliding name is drawn every 100 ms, and only while it slides. */
function animate(on: boolean): void {
  if (on && animTimer === undefined && !stopped) animTimer = setInterval(redraw, SLIDE_STEP);
  if ((!on || stopped) && animTimer !== undefined) {
    clearInterval(animTimer);
    animTimer = undefined;
  }
}
const redraw = () => {
  if (!stopped && ready) void flush();
};

/** Every second: start a routine when its time comes, flash when a step's time is up, move the bars. */
function tick(): void {
  try {
    if (ready) step(); // not before the settings and the bar's clock are read
  } catch (e) {
    report(e);
  }
  state.blink = !state.blink;
  redraw();
}
function step(): void {
  autoStart();
  const now = localNow();
  const r = runRoutine();
  // the bar's clock was set back: a step can't have begun in the future (only once the bar's time zone is known)
  if (state.run && !isNaN(state.off) && state.run.began > now) state.run.began = now;
  if (live(now) && r && state.run && !state.run.finishedAt) {
    const left = curEnd(state.run, r) - now;
    if (left <= 0 && state.lastLeft > 0 && state.flash && state.lastLeft !== Infinity) state.flashUntil = Date.now() + FLASH_MS;
    state.lastLeft = left;
  }
}
/** The bar's time zone, from its clock: on start and every 10 minutes (summer time may begin). */
async function checkTime(): Promise<void> {
  try {
    const a = (await device.TimeGet()) as { timestamp?: unknown };
    const off = offsetOf(a && a.timestamp);
    if (off !== null && Math.abs(off) <= 14 * 60) state.off = off;
  } catch (e) {
    report(e);
  }
}

export function main(): void {
  restore();
  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let timeTimer: ReturnType<typeof setInterval> | undefined;
  let unbind: (() => void) | undefined;
  const quit = () => {
    stopped = true;
    if (tickTimer !== undefined) clearInterval(tickTimer);
    if (timeTimer !== undefined) clearInterval(timeTimer);
    tickTimer = timeTimer = undefined;
    animate(false);
    if (unbind) unbind();
    unbind = undefined;
    save();
    device.DisplayClear({ application_name: APP }).catch(report);
  };
  const onInput = (event: unknown) => {
    const ev = event as { key?: string; action?: string; delta?: number };
    const key = ev.key || "";
    if (key !== "encoder" && ev.action !== "short") return;
    state.flashUntil = 0;
    const now = localNow();
    const running = live(now) && !!state.run;
    if (key === "back") {
      if (state.view === "plan") state.view = "main";
      else if (running) {
        if (Date.now() < state.confirmUntil) {
          state.run!.stopped = true;
          state.confirmUntil = 0;
          save();
        } else state.confirmUntil = Date.now() + CONFIRM_MS;
      } else return quit();
    } else if (key === "start") {
      state.confirmUntil = 0;
      if (state.view === "plan") state.view = "main";
      else if (running) {
        if (Date.now() >= state.bravoUntil) stepDone(); // a second press during "Bravo" does not skip the next step
      } else {
        // start the routine on screen now: the plan stays anchored to its deadline, so starting early gives free time
        const ups = upcoming(now);
        const u = ups[state.preview % Math.max(1, ups.length)];
        // today's routine, or one that starts within the hour (lights out after midnight)
        if (u && (dayOf(u.deadline) === dayOf(now) || u.start - now <= 3600000)) {
          state.run = newRun(u.r, u.day);
          state.lastLeft = Infinity;
          save();
        }
      }
    } else if (key === "ok") {
      state.confirmUntil = 0;
      state.view = state.view === "plan" ? "main" : "plan";
    } else if (key === "encoder") {
      const d = ev.delta || (ev.action === "counterclockwise" ? -1 : 1);
      if (running && state.view === "main") {
        state.bravoUntil = 0;
        moveStep(d > 0 ? 1 : -1);
      } else state.preview = Math.max(0, state.preview + (d > 0 ? 1 : -1)) % 2;
    }
    redraw();
  };
  unbind = listen("input", onInput);
  tickTimer = setInterval(tick, 1000);
  timeTimer = setInterval(() => void checkTime(), TIME_CHECK_MS);
  // the first drawing waits for the settings (no "No routine set" for an instant)
  Promise.all([loadValues().catch(() => null), checkTime()])
    .then(([v]) => {
      applySettings(v as SettingsValues | null);
      fitRun();
      ready = true;
      tick();
    })
    .catch(report);
}

main();
