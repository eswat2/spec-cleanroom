const ADJECTIVES = [
  'brave', 'calm', 'eager', 'fancy', 'gentle', 'happy', 'jolly', 'kind',
  'lively', 'nice', 'proud', 'silly', 'witty', 'bright', 'clever', 'swift',
  'noble', 'bold', 'keen', 'grand', 'warm', 'cool', 'super', 'epic'
];

const NOUNS = [
  'otter', 'falcon', 'panda', 'tiger', 'badger', 'dolphin', 'eagle', 'fox',
  'koala', 'lemur', 'owl', 'rabbit', 'seal', 'wolf', 'bear', 'lion',
  'hawk', 'lynx', 'bison', 'puma', 'finch', 'heron', 'orca', 'swan'
];

function generateRoomSlug() {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  // 3-digit numeric suffix in inclusive range 100..999
  const num = Math.floor(Math.random() * 900) + 100;
  return `${adj}-${noun}-${num}`;
}

const SLUG_REGEX = /^[a-z]+-[a-z]+-\d{3}$/;

module.exports = {
  generateRoomSlug,
  SLUG_REGEX
};
