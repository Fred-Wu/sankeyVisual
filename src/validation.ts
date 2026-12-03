/** Limits apply before parsing report-controlled strings or allocating graph state. */
export const maxStateLength = 512_000;
export const maxStateEntries = 2000;
export const maxKeyLength = 8192;

export function safeColour(value: unknown, fallback = "#4e79a7"): string {
    if (typeof value !== "string" || value.length > 128) return fallback;
    const colour = value.trim();
    // SVG paint servers, CSS variables and context-dependent keywords are not colours.
    if (!/^(#[\da-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([\d\s.,%+/-]+\))$/i.test(colour)
        || /^(?:none|inherit|initial|unset|revert|currentcolor)$/i.test(colour)
        || !CSS.supports("color", colour)) return fallback;
    return colour;
}

export function finiteSetting(value: unknown, fallback: number, min: number, max: number): number {
    return typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

export function validKey(key: string): boolean {
    return key.length <= maxKeyLength && !["__proto__", "constructor", "prototype"].includes(key);
}

export function readDictionary(value: unknown): Record<string, unknown> {
    if (typeof value !== "string" || value.length > maxStateLength) return Object.create(null);
    try {
        const parsed = JSON.parse(value);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return Object.create(null);
        return Object.fromEntries(Object.entries(parsed).filter(([key]) => validKey(key)).slice(0, maxStateEntries));
    } catch {
        return Object.create(null);
    }
}

export function writeDictionary(value: Record<string, unknown>): string {
    const entries: string[] = [];
    let length = 2;
    for (const key of Object.keys(value).filter(validKey).sort().slice(0, maxStateEntries)) {
        const entry = `${JSON.stringify(key)}:${JSON.stringify(value[key])}`;
        length += entry.length + 1;
        if (length > maxStateLength) break;
        entries.push(entry);
    }
    return `{${entries.join(",")}}`;
}
