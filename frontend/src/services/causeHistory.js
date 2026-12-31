import { percent } from "./words";

// What arrived between two versions of an answer, and what it changed, as lines of text.
// Without an `older` version, there is nothing to compare.
export function whatChanged(newer, older) {
  if (!older) return [];
  const lines = [];
  const before = new Map(older.evidence.map((e) => [e.name, e]));
  for (const e of newer.evidence) {
    const old = before.get(e.name);
    if (!old) lines.push(`New: ${e.statement}`);
    else if (old.value !== e.value) lines.push(`Changed: ${e.statement} (before: ${old.statement})`);
    before.delete(e.name);
  }
  for (const e of before.values()) lines.push(`No longer counts: ${e.statement}`);

  const oldProbability = Object.fromEntries(older.causes.map((c) => [c.name, c.probability]));
  const moved = newer.causes
    .map((c) => ({ ...c, before: oldProbability[c.name] ?? 0 }))
    .filter((c) => percent(c.before) !== percent(c.probability))
    .sort((a, b) => Math.abs(b.probability - b.before) - Math.abs(a.probability - a.before));
  if (moved.length) lines.push(moved.slice(0, 3).map((c) => `${c.label} ${percent(c.before)} → ${percent(c.probability)}`).join(", "));
  if (!lines.length) lines.push("Only the suggestion changed");
  return lines;
}
