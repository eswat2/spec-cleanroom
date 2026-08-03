/** Adjective/noun lists for board id generation (§6.1). */
export const ADJECTIVES = [
  "brave",
  "calm",
  "clever",
  "cosmic",
  "eager",
  "gentle",
  "happy",
  "jolly",
  "keen",
  "lively",
  "mighty",
  "noble",
  "proud",
  "quick",
  "rapid",
  "silent",
  "swift",
  "vivid",
  "witty",
  "zesty",
];

export const NOUNS = [
  "otter",
  "falcon",
  "panda",
  "tiger",
  "river",
  "comet",
  "maple",
  "orbit",
  "pixel",
  "coral",
  "ember",
  "harbor",
  "meadow",
  "nebula",
  "pebble",
  "quill",
  "ridge",
  "spark",
  "willow",
  "zenith",
];

/**
 * Generate a board id: two lowercase words + 3-digit suffix (100–999).
 * Pattern: ^[a-z]+-[a-z]+-\d{3}$
 */
export function generateBoardId() {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const num = 100 + Math.floor(Math.random() * 900); // 100–999 inclusive
  return `${adj}-${noun}-${num}`;
}
