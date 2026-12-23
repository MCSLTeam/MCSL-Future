/**
 * Port of WPF `McVersion`, `McVersionExtensions`, and `McVersionSequencer`
 * (`src/MCServerLauncher.Common/Minecraft/*.cs` at commit `daaaca73`), enhanced with
 * release-stage ordering (release > rc > pre > beta/alpha/snapshot) and tie-breaking
 * so modern Mojang versions (e.g. `26.4`, `26.4-rc-2`, `1.21.11`, `1.21.11-pre5`,
 * `26.3-neoforge`) and build strings sort cleanly newest-first.
 */

export interface McVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

export const MC_VERSION_MIN: McVersion = { major: 0, minor: 0, patch: 0 };
export const MC_VERSION_MAX: McVersion = {
  major: 65535,
  minor: 65535,
  patch: 65535,
};

const MAX_UINT16 = 65535;

/** Format a structured `McVersion` as `major.minor.patch`. */
export function formatMcVersion(version: McVersion): string {
  return `${version.major}.${version.minor}.${version.patch}`;
}

/** Normalize a display version string with a single leading `v` prefix. */
export function formatVersionTag(version?: string | null): string {
  const trimmed = (version ?? "").trim();
  if (!trimmed) return "-";
  return /^v/i.test(trimmed) ? `v${trimmed.slice(1)}` : `v${trimmed}`;
}

/**
 * Parse a strict 1–3 numeric dot-separated Minecraft version (`McVersion.Of`).
 * Throws an `Error` if the string is empty or contains non-numeric components.
 */
export function parseMcVersion(version: string): McVersion {
  const trimmed = version.trim();
  if (!trimmed) {
    throw new Error("Version string cannot be null or empty");
  }
  const rawParts = trimmed.split(".").filter((p) => p.length > 0);
  if (rawParts.length < 1 || rawParts.length > 3) {
    throw new Error(
      `Invalid minecraft version format '${version}'. Expected 1-3 numeric components separated by dots.`,
    );
  }
  const parts = rawParts.map((part) => {
    if (!/^\d+$/.test(part)) {
      throw new Error(`Invalid version component '${part}' in version '${version}'`);
    }
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > MAX_UINT16) {
      throw new Error(`Version component '${part}' out of range (0-${MAX_UINT16})`);
    }
    return value;
  });
  return {
    major: parts[0],
    minor: parts[1] ?? 0,
    patch: parts[2] ?? 0,
  };
}

/** Safely parse a strict Minecraft version, returning `null` if invalid. */
export function tryParseMcVersion(version: string): McVersion | null {
  try {
    return parseMcVersion(version);
  } catch {
    return null;
  }
}

/** Compare two `McVersion` structs (`< 0` if `a < b`, `0` if equal, `> 0` if `a > b`). */
export function compareMcVersion(left: McVersion, right: McVersion): number {
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  return left.patch - right.patch;
}

export function isMcVersionGreaterThan(left: McVersion, right: McVersion): boolean {
  return compareMcVersion(left, right) > 0;
}

export function isMcVersionGreaterOrEqual(left: McVersion, right: McVersion): boolean {
  return compareMcVersion(left, right) >= 0;
}

export function isMcVersionLessThan(left: McVersion, right: McVersion): boolean {
  return compareMcVersion(left, right) < 0;
}

export function isMcVersionLessOrEqual(left: McVersion, right: McVersion): boolean {
  return compareMcVersion(left, right) <= 0;
}

/**
 * Check whether `version` matches a wildcard pattern (`McVersionExtensions.In`),
 * e.g. `1.16.5` in `1.16.*`, `1.*.5`, or `1.*.*`.
 */
export function isMcVersionInPattern(version: McVersion, pattern: string): boolean {
  const parts = pattern.trim().split(".");
  if (parts.length !== 3) return false;
  const match = (digit: number, part: string) =>
    part === "*" || (/^\d+$/.test(part) && digit === Number(part));
  return (
    match(version.major, parts[0]) &&
    match(version.minor, parts[1]) &&
    match(version.patch, parts[2])
  );
}

/** Inclusive range check (`McVersionExtensions.Between`). */
export function isMcVersionBetween(
  version: McVersion,
  min: McVersion | string,
  max: McVersion | string,
): boolean {
  const minVer = typeof min === "string" ? parseMcVersion(min) : min;
  const maxVer = typeof max === "string" ? parseMcVersion(max) : max;
  return compareMcVersion(version, minVer) >= 0 && compareMcVersion(version, maxVer) <= 0;
}

/**
 * WPF `McVersionSequencer` codename mapping.
 * Kept verbatim for parity with legacy Bedrock / proxy / mirror tags.
 */
const SPECIAL_VERSION_TUPLES: Readonly<Record<string, readonly [number, number, number, number]>> = {
  horn: [1, 19, 2, 0],
  GreatHorn: [1, 19, 3, 0],
  Executions: [1, 19, 4, 0],
  Trials: [1, 20, 1, 0],
  Net: [1, 20, 2, 0],
  Whisper: [1, 20, 4, 0],
  general: [0, 0, 0, 0],
  snapshot: [0, 0, 0, 0],
  release: [0, 0, 0, 0],
};

interface VersionSortKey {
  major: number;
  minor: number;
  patch: number;
  /** 4 = stable release, 3 = rc, 2 = pre-release, 1 = beta/alpha/snapshot, 0 = special/unknown */
  stage: number;
  /** Secondary number (e.g. rc/pre/build revision or 4th numeric component) */
  sub: number;
}

const SNAPSHOT_RE = /^(\d+)w(\d+)([a-z])$/i;
const RELEASE_STAGE_RE = /(?:^|[-_.])(rc|pre(?:-?release)?|beta|alpha|snapshot)[-_.]?(\d+)?/i;
const CORE_VERSION_EXTRACT_RE = /(\d+\.\d+(?:\.\d+)?(?:-(?:rc|pre|beta|alpha)[-_.]?\d+)?)/i;

function versionToSortKey(rawVersion: string): VersionSortKey {
  const version = rawVersion.trim();
  if (!version) {
    return { major: 0, minor: 0, patch: 0, stage: 0, sub: 0 };
  }

  // Exact WPF codenames (e.g. `horn`, `Trials`, `Whisper`)
  if (!version.includes(".") && !version.includes("-")) {
    const special = SPECIAL_VERSION_TUPLES[version];
    if (special) {
      return {
        major: special[0],
        minor: special[1],
        patch: special[2],
        stage: special[0] > 0 ? 4 : 0,
        sub: special[3],
      };
    }
  }

  // Minecraft snapshot format (e.g. `24w14a`)
  const snapMatch = SNAPSHOT_RE.exec(version);
  if (snapMatch) {
    const year = Number(snapMatch[1]);
    const week = Number(snapMatch[2]);
    const revision = snapMatch[3].toLowerCase().charCodeAt(0) - 96;
    return { major: year, minor: week, patch: revision, stage: 1, sub: 0 };
  }

  // Detect pre-release / RC / beta / alpha / snapshot stage before stripping tokens
  const lower = version.toLowerCase();
  let stage = 4;
  let stageNum = 0;
  const stageMatch = RELEASE_STAGE_RE.exec(lower);
  if (stageMatch) {
    const label = stageMatch[1];
    if (label === "rc") stage = 3;
    else if (label.startsWith("pre")) stage = 2;
    else stage = 1;
    stageNum = stageMatch[2] ? Number(stageMatch[2]) : 0;
  }

  // Strip the matched stage suffix so its digits do not pollute patch/sub parsing
  const base = stageMatch
    ? lower.slice(0, stageMatch.index) + lower.slice(stageMatch.index + stageMatch[0].length)
    : lower;

  const numericParts = base
    .replace(/[-_]/g, ".")
    .split(".")
    .map((p) => p.replace(/\D+/g, ""))
    .filter((p) => p.length > 0)
    .map((p) => Number(p))
    .filter((n) => Number.isFinite(n));

  if (numericParts.length === 0) {
    return { major: 0, minor: 0, patch: 0, stage: 0, sub: 0 };
  }

  const major = numericParts[0] ?? 0;
  const minor = numericParts[1] ?? 0;
  const patch = numericParts[2] ?? 0;
  const fourth = numericParts[3] ?? 0;

  return {
    major,
    minor,
    patch,
    stage,
    sub: stageMatch ? stageNum : fourth,
  };
}

/**
 * Compare two Minecraft / server version strings ascending (`< 0` if `a < b`).
 * Stable releases rank above `rc`, `pre`, and `beta`/`alpha`/`snapshot` for the same base version.
 */
export function compareMcVersionStrings(a: string, b: string): number {
  const ka = versionToSortKey(a);
  const kb = versionToSortKey(b);
  if (ka.major !== kb.major) return ka.major - kb.major;
  if (ka.minor !== kb.minor) return ka.minor - kb.minor;
  if (ka.patch !== kb.patch) return ka.patch - kb.patch;
  if (ka.stage !== kb.stage) return ka.stage - kb.stage;
  if (ka.sub !== kb.sub) return ka.sub - kb.sub;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/**
 * Sort a list of Minecraft versions newest-first (port of WPF `McVersionSequencer.Sequence`).
 * Returns a new array without mutating the input.
 */
export function sequenceMcVersions(versions: readonly string[]): string[] {
  return [...versions].sort((a, b) => compareMcVersionStrings(b, a));
}

/**
 * Extract a likely Minecraft version token from a jar filename (e.g. `paper-1.21.4-232.jar` -> `1.21.4`).
 */
export function extractMcVersion(text: string): string | null {
  const m = CORE_VERSION_EXTRACT_RE.exec(text);
  return m ? m[1] : null;
}

/**
 * Compare two build filenames or version labels naturally descending (newest/highest build first).
 */
export function compareBuildLabelsDesc(a: string, b: string): number {
  const va = extractMcVersion(a);
  const vb = extractMcVersion(b);
  if (va && vb) {
    const mcCmp = compareMcVersionStrings(vb, va);
    if (mcCmp !== 0) return mcCmp;
  }
  return b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" });
}
