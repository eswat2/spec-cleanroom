/** Adjectives and nouns for room slug generation (§6.1). */
export const ADJECTIVES = [
  'brave', 'calm', 'clever', 'crisp', 'eager', 'fair', 'gentle', 'happy',
  'jolly', 'keen', 'lively', 'merry', 'noble', 'proud', 'quick', 'rapid',
  'sharp', 'smart', 'swift', 'tidy', 'vivid', 'witty', 'bold', 'bright',
  'cool', 'daring', 'fancy', 'grand', 'honest', 'lucky', 'mighty', 'neat',
  'plucky', 'quiet', 'solid', 'steady', 'sturdy', 'sunny', 'warm', 'zesty',
];

export const NOUNS = [
  'otter', 'falcon', 'tiger', 'panda', 'eagle', 'whale', 'fox', 'wolf',
  'bear', 'hawk', 'lynx', 'moose', 'raven', 'shark', 'snake', 'stork',
  'swan', 'toad', 'trout', 'viper', 'crane', 'deer', 'dove', 'duck',
  'finch', 'goose', 'heron', 'horse', 'koala', 'lemur', 'llama', 'mouse',
  'owl', 'pike', 'quail', 'robin', 'seal', 'snail', 'sparrow', 'zebra',
];

/**
 * Generate a room id: two-lowercase-words + 3-digit suffix (100–999).
 * Pattern: ^[a-z]+-[a-z]+-\d{3}$
 */
export function generateRoomId() {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const num = 100 + Math.floor(Math.random() * 900); // 100–999 inclusive
  return `${adj}-${noun}-${num}`;
}
