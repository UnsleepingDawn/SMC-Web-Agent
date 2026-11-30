/**
 * Split a pasted roster into names.
 *
 * People copy names out of chat, Excel and documents, so the separator is
 * whatever happened to be there: one name per line, a comma in either width,
 * a 顿号, a semicolon, a tab, or a run of spaces. A single half-width space is
 * deliberately not a separator, because an English name would be torn apart.
 * Entries are trimmed, de-duplicated by first occurrence so the pasted order
 * survives, and pure numbers are dropped: an indexed paste ("1、张三") splits
 * on the 顿号 and would otherwise leave the index behind as a member.
 */
const NAME_SEPARATORS = /[\r\n,\uFF0C\u3001;\uFF1B\t\u3000]+| {2,}/;

function normalizeName(value: string): string {
	return value
		// A stray separator at either end is common when the list was pasted
		// from a table cell; names never start or end with these.
		.replace(/^[|/\\\s]+/, "")
		.replace(/[|/\\\s]+$/, "")
		.trim();
}

export function parseNameList(text: string): string[] {
	if (!text) return [];
	const seen = new Set<string>();
	const names: string[] = [];
	for (const chunk of text.split(NAME_SEPARATORS)) {
		const name = normalizeName(chunk);
		if (!name || /^\d+$/.test(name) || seen.has(name)) continue;
		seen.add(name);
		names.push(name);
	}
	return names;
}
