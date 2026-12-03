import { randomBytes } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/**
 * A new random id, such as `r_` followed by 26 characters.
 *
 * Each id carries 128 random bits. A review's link is the only thing that
 * keeps people outside a review out of it, so a review id must be
 * unguessable. Comment and document ids use the same form so that no id
 * gives away how many others exist.
 */
export function randomId(prefix: 'r' | 'd' | 'c'): string {
  const bytes = randomBytes(16);
  let bits = 0;
  let value = 0;
  let text = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += ALPHABET[(value >>> bits) & 31];
    }
  }
  if (bits > 0) text += ALPHABET[(value << (5 - bits)) & 31];
  return `${prefix}_${text}`;
}
