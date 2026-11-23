/**
 * Which people a missed-count chart may show.
 *
 * The dashboard cards and the poster both chart accumulated misses, but they
 * only want the people who are missing this week. Keeping the filter here means
 * the two surfaces cannot drift apart on who is included.
 */

/**
 * Keep only the rows whose name is in `names`, preserving the server's order.
 *
 * The order matters: the server already sorts by severity, so filtering rather
 * than re-sorting keeps the most serious offenders first.
 */
export function filterMissedByName<T extends { name: string }>(
	rows: T[],
	names: Iterable<string>,
): T[] {
	const allowed = new Set(names);
	return rows.filter((row) => allowed.has(row.name));
}
