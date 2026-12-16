/** Latin letters that Unicode decomposition leaves whole, written out in plain letters. */
const PLAIN_LETTERS: Record<string, string> = {
  ø: "o",
  Ø: "O",
  ł: "l",
  Ł: "L",
  đ: "d",
  Đ: "D",
  ß: "ss",
  æ: "ae",
  Æ: "AE",
  œ: "oe",
  Œ: "OE",
  þ: "th",
  Þ: "TH",
  ð: "d",
  Ð: "D",
};

/**
 * A person's name as safe file name text: plain a-z and 0-9 joined by single hyphens.
 * Accented and common Latin letters become their plain form ("Søren" -> "soren",
 * "Łukasz" -> "lukasz"). Returns an empty string when nothing usable is left, so the
 * caller can pick its own fallback word.
 */
export function fileNameSlug(name: string, maxLength = 40): string {
  return name
    .replace(/[øØłŁđĐßæÆœŒþÞðÐ]/g, (letter) => PLAIN_LETTERS[letter] ?? letter)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
}
