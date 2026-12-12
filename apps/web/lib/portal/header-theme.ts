/**
 * Dark gradient header themes for <CardHeader> in shared components rendered inside
 * the customer portal. Same three themes as the portal <Section> headers
 * (globals.css .hdr-*), alternated by position. Plain module: usable anywhere.
 */
const THEMES = ["hdr-indigo", "hdr-teal", "hdr-graphite"] as const;

export function themedCardHeader(index: number) {
  return `${THEMES[((index % 3) + 3) % 3]} py-3.5 text-white [&_h3]:text-white [&_svg]:text-white/80`;
}

/** Card wrapper class so the gradient header follows the rounded corners. */
export const themedCard = "overflow-hidden";
