// AR-03 upgrade impact analysis: what changes for an installation when its active release moves from one version to
// another. Contract keys are name@major.minor.patch and immutable, so comparing pins is exact. A removed contract or a
// major-version change is breaking (data or behaviour may not carry over); minor and patch changes are compatible.
// Rollback is the same analysis in the other direction.

export interface UpgradeImpact {
  added: string[];
  removed: string[];
  changed: { name: string; from: string; to: string; level: "major" | "minor" | "patch" }[];
  unchanged: number;
  breaking: boolean;
}

const parse = (key: string) => {
  const match = /^(.+)@(\d+)\.(\d+)\.(\d+)$/.exec(key);
  if (!match) throw new TypeError(`invalid contract key: ${key}`);
  return { name: match[1], major: Number(match[2]), minor: Number(match[3]), patch: Number(match[4]) };
};

/** Server-computed impact (voiceup_engine_upgrade_impact); authoritative for confirmation. */
export interface ServerImpact {
  fromVersion: number; toVersion: number; breaking: boolean; removed: string[]; majorChanged: string[];
  /** Present only for breaking moves: pass it back to activate exactly this move. */
  acknowledgement: string | null;
}

export function analyzeUpgrade(fromPins: readonly string[], toPins: readonly string[]): UpgradeImpact {
  const byName = (pins: readonly string[]) => {
    const map = new Map<string, string[]>();
    for (const key of pins) {
      const { name } = parse(key);
      map.set(name, [...(map.get(name) ?? []), key]);
    }
    return map;
  };
  const before = byName(fromPins);
  const after = byName(toPins);
  const added: string[] = [];
  const removed: string[] = [];
  const changed: UpgradeImpact["changed"] = [];
  let unchanged = 0;
  for (const [name, keys] of after) {
    const old = before.get(name);
    if (!old) { added.push(...keys); continue; }
    if (keys.length === 1 && old.length === 1) {
      if (keys[0] === old[0]) { unchanged += 1; continue; }
      const a = parse(old[0]);
      const b = parse(keys[0]);
      changed.push({ name, from: old[0], to: keys[0], level: a.major !== b.major ? "major" : a.minor !== b.minor ? "minor" : "patch" });
      continue;
    }
    // Several versions of one contract pinned together: compare as sets.
    for (const key of keys) if (old.includes(key)) unchanged += 1; else added.push(key);
    for (const key of old) if (!keys.includes(key)) removed.push(key);
  }
  for (const [name, keys] of before) if (!after.has(name)) removed.push(...keys);
  added.sort(); removed.sort(); changed.sort((x, y) => x.name.localeCompare(y.name));
  // Same rule as the database (engine.release_impact, 20261222010000): breaking when some current pin has no target pin
  // with the same name and major version.
  const target = toPins.map(parse);
  const breaking = fromPins.map(parse).some((f) => !target.some((t) => t.name === f.name && t.major === f.major));
  return { added, removed, changed, unchanged, breaking };
}
