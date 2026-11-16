/**
 * Topic-aware card colours.
 *
 * A generated board should read meaningfully: Mars is red, Jupiter is yellow,
 * Earth is blue/green, an IC engine is warm yellow-orange, water is blue and a
 * plant cell is green. The backend may suggest an accent, but a model's colour
 * choice is not reliable enough to carry that meaning on its own. This module
 * gives the canvas a deterministic semantic fallback: the first recognised
 * subject wins, and only unrelated cards fall back to the branch palette.
 */

export type TopicColor =
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "mint"
  | "blue"
  | "purple"
  | "pink"
  | "coral"
  | "gray";

type Rule = { color: TopicColor; words: string[] };

/**
 * Named subjects come first: "Mars" must be red even though "planet" would
 * otherwise land in the generic astronomy bucket.
 */
const SUBJECT_RULES: Rule[] = [
  {
    color: "red",
    words: ["mars", "volcano", "volcanic", "lava", "magma", "fire", "wildfire", "combustion", "blood", "heart", "artery", "war", "revolution", "inflammation", "infection", "fever", "danger", "emergency"],
  },
  {
    color: "yellow",
    words: ["jupiter", "saturn", "sun", "solar", "solar system", "gold", "honey", "bee", "bees", "engine", "engines", "ic engine", "internal combustion", "diesel", "petrol", "gasoline", "turbine", "boiler", "steam engine", "steam", "heat", "thermal", "energy", "light", "electricity", "desert", "sand", "wheat", "banana", "lemon", "candle", "fuel"],
  },
  {
    color: "orange",
    words: ["venus", "rust", "autumn", "orange", "carrot", "copper", "bronze", "sunset", "amber", "fox", "tiger", "chemical", "chemistry"],
  },
  {
    color: "blue",
    words: ["earth", "neptune", "uranus", "ocean", "sea", "water", "river", "lake", "ice", "glacier", "sky", "atmosphere", "rain", "storm", "wind", "marine", "fish", "shark", "whale", "computer", "software", "algorithm", "programming", "code", "data", "network", "internet", "artificial intelligence", "machine learning", "mathematics", "maths", "mathematics", "physics", "astronomy", "space", "rocket", "satellite"],
  },
  {
    color: "green",
    words: ["plant", "plants", "tree", "trees", "forest", "leaf", "leaves", "photosynthesis", "biology", "cell", "cells", "ecology", "ecosystem", "nature", "agriculture", "farm", "crop", "bacteria", "fungus", "recycle", "sustainability", "climate", "geology", "mineral", "dna", "gene", "genes", "evolution", "enzyme", "protein"],
  },
  {
    color: "mint",
    words: ["water cycle", "oxygen", "medicine", "health", "hospital", "virus", "immune", "vaccine", "nutrition", "vitamin", "wellness", "breathing", "respiration"],
  },
  {
    color: "purple",
    words: ["galaxy", "galaxies", "universe", "cosmos", "nebula", "black hole", "quantum", "philosophy", "psychology", "consciousness", "religion", "myth", "mythology", "magic", "dream", "music", "sound"],
  },
  {
    color: "pink",
    words: ["love", "romance", "flower", "flowers", "rose", "fashion", "beauty", "emotion", "brain", "neuroscience", "poetry", "literature", "language", "languages"],
  },
  {
    color: "coral",
    words: ["history", "civilization", "culture", "anthropology", "archaeology", "society", "education", "coral", "reef", "ancient", "medieval", "renaissance"],
  },
  {
    color: "gray",
    words: ["moon", "mercury", "silver", "stone", "concrete", "steel", "iron", "metal", "machine", "machines", "industrial", "factory", "robot", "telescope", "satellite dish"],
  },
];

const BY_WORD = new Map<string, TopicColor>();
for (const rule of SUBJECT_RULES) {
  for (const word of rule.words) {
    if (!BY_WORD.has(word)) BY_WORD.set(word, rule.color);
  }
}

const HAS_WORD_BOUNDARIES = /^[\w\s-]+$/;

function matches(haystack: string, word: string): boolean {
  if (word.includes(" ") || !HAS_WORD_BOUNDARIES.test(word)) {
    return haystack.includes(word);
  }
  const index = haystack.indexOf(word);
  if (index === -1) return false;
  // Word-boundary check keeps "earth" from matching "earthquake" and
  // "space" from matching "spacecraft".
  const before = index === 0 ? " " : haystack[index - 1];
  const after = index + word.length >= haystack.length ? " " : haystack[index + word.length];
  return !/[\w]/.test(before) && !/[\w]/.test(after);
}

/**
 * Best semantic colour for a piece of text, or null when the subject is not
 * recognised. `title` should be passed first; content is only a fallback so a
 * keyword in a long paragraph does not repaint an unrelated card.
 */
export function topicColorFor(text?: string | null): TopicColor | null {
  if (!text) return null;
  const haystack = ` ${String(text).toLowerCase().replace(/[_*`#>|]/g, " ")} `;
  if (!haystack.trim()) return null;

  let best: { color: TopicColor; score: number } | null = null;
  for (const [word, color] of BY_WORD) {
    if (!matches(haystack, word)) continue;
    // Longer phrases are more specific ("steam engine" beats "engine").
    const score = word.length;
    if (!best || score > best.score) best = { color, score };
  }
  return best?.color ?? null;
}

/** First semantic colour found in any of the supplied strings. */
export function firstTopicColor(...candidates: Array<string | null | undefined>): TopicColor | null {
  for (const candidate of candidates) {
    const color = topicColorFor(candidate);
    if (color) return color;
  }
  return null;
}
