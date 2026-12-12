/**
 * A UUID that can never match a real row. Used as an `.in()` placeholder so a
 * customer with zero bins gets zero rows instead of an unfiltered query.
 */
export const NO_MATCH = "00000000-0000-0000-0000-000000000000";
