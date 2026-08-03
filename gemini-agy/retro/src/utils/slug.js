const ADJECTIVES = [
  "brave", "calm", "clever", "eager", "gentle", "happy", "jolly", "kind",
  "lively", "mighty", "nimble", "proud", "quick", "quiet", "shiny", "silent",
  "swift", "wise", "bright", "bold"
];

const NOUNS = [
  "otter", "badger", "falcon", "fox", "hawk", "owl", "panther", "puffin",
  "robin", "tiger", "bear", "dolphin", "eagle", "koala", "lion", "panda",
  "rabbit", "wolf", "zebra", "lynx"
];

export function generateBoardSlug() {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const num = Math.floor(Math.random() * 900) + 100; // 100..999 inclusive
  return `${adj}-${noun}-${num}`;
}
