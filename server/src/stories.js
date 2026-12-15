import { slugTitle } from './titles.js';

/**
 * Story clustering + soft-news detection.
 *
 * GDELT emits one row per article. A single wire story is often republished
 * verbatim by dozens of outlets, so counting articles alone crowns syndicated
 * copy as "top news". We derive a deterministic story fingerprint from the URL
 * slug (first four meaningful words, in order). Outlets running the same slug
 * collapse into one story cluster, and coverage = number of distinct outlets.
 */

const STOP_WORDS = new Set(
  ('the a an and or of in on for to from at by with as is are was were be been being this that these those ' +
   'after before over under about into its it his her their our your new says say said will would could has have had ' +
   'not but than then they them we you he she who what when where why how more most also amid').split(' '),
);

// Wire-service / live-blog noise that precedes the actual headline in slugs.
const SLUG_PREFIXES = new Set(['live', 'breaking', 'watch', 'update', 'exclusive', 'video', 'photos', 'report']);

export function tokenizeHeadline(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // Unicode-aware: Cyrillic, Greek, Arabic, Devanagari… headlines cluster too.
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => [...t].length >= 3 && !STOP_WORDS.has(t) && !SLUG_PREFIXES.has(t) && !/^\d+$/.test(t));
}

/** Deterministic cluster key; null means "no usable slug" (article stands alone). */
export function computeStoryKey(url) {
  const slug = slugTitle(url);
  if (!slug) return null;
  const tokens = tokenizeHeadline(slug);
  if (tokens.length < 2) return null;
  return tokens.slice(0, 4).join(' ');
}

const SOFT_SLUG_PATTERNS = [
  /(?:^|[-_/])(?:best|top)[-_]?\d+/, /\bthings[-_]to[-_]do\b/, /\bgifts?\b/, /\bgift[-_ ]?(?:guide|idea|ideas)\b/,
  /\brecipes?\b/, /\bhoroscopes?\b/, /\bcrossword\b/, /\bbox[-_]office\b/, /\b(?:movie|album|game|tv)[-_]review\b/,
  /\bconcerts?\b/, /\bfestival\b/, /\bcelebrity\b/, /\bchristmas\b/, /\bholiday\b/, /\bnew[-_]year\b/,
  /\bblack[-_]friday\b/, /\bcyber[-_]monday\b/, /\brestaurant\b/, /\bburger\b/, /\bdiet\b/, /\bfitness\b/,
  /\bfashion\b/, /\bbeauty\b/, /\btravel\b/, /\bvacation\b/, /\bcruise\b/, /\bweather[-_]forecast\b/,
  /\blottery\b/, /\broyal[-_]family\b/, /\bgraphic\b/, /\bhow[-_]to[-_]watch\b/,
  /\btour(?:[-_]dates)?\b/, /\bwalk[-_]of[-_]fame\b/, /\balbum\b/, /\btrailer\b/, /\bnetflix\b/,
  /\bgrammys?\b/, /\boscars?\b/, /\bplaylist\b/, /\bpodcast\b/, /\bdeals?\b/, /\bcoupons?\b/,
];

const SOFT_PATH = /\/(?:ixp|entertainment|celebrity|lifestyle|food|drink|travel|sports?|recipes|horoscopes?|games?|puzzles?|competitions?|offers?|deals?|shopping|fashion|beauty|weather|tv)(?:\/|$)/i;

/** Mild damping for listicles / lifestyle / wire filler that mentions dozens of places. */
export function isSoftStory(article) {
  const slug = (slugTitle(article.url) || '').toLowerCase();
  if (SOFT_SLUG_PATTERNS.some((re) => re.test(slug))) return true;
  try {
    return SOFT_PATH.test(new URL(article.url).pathname);
  } catch {
    return false;
  }
}

// Wire services for paid press releases; any cluster they carry is promotional.
const PR_DOMAINS = new Set([
  'prnewswire.com', 'globenewswire.com', 'businesswire.com', 'einpresswire.com', 'pr-inside.com',
  'accessnewswire.com', 'newsfilecorp.com', 'prweb.com', 'openpr.com', 'prlog.org', 'issuewire.com',
  'newswire.com', 'prfree.org', 'pressat.co.uk', 'ots.at', 'presseportal.de', 'marketscreener.com',
]);
const PR_PATH = /\/(?:press[-_]?releases?|pressemitteilung(?:en)?|communiques?[-_]de[-_]presse|news[-_]releases?)(?:\/|$)/i;

export function isPressRelease(article) {
  if (PR_DOMAINS.has(article.domain)) return true;
  try { return PR_PATH.test(new URL(article.url).pathname); } catch { return false; }
}
