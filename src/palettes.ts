// Palette sources and redistribution notices: THIRD_PARTY_NOTICES.md.
import { schemeCategory10, schemeObservable10, schemeTableau10, schemeDark2, schemeSet2, schemePaired } from "d3";

export const defaultNodePaletteMode = "reportPalette" as const;

export const nodePaletteColors = {
    category10: schemeCategory10,
    observable10: schemeObservable10,
    tableau: schemeTableau10,
    dark2: schemeDark2,
    set2: schemeSet2,
    paired: schemePaired,
} as const;

export type CustomNodePaletteMode = keyof typeof nodePaletteColors;
export type NodePaletteMode = typeof defaultNodePaletteMode | CustomNodePaletteMode;

export function isNodePaletteMode(value: string | undefined): value is NodePaletteMode {
    return value === defaultNodePaletteMode || Object.hasOwn(nodePaletteColors, value);
}

export function getNodePaletteColors(mode: NodePaletteMode): string[] | undefined {
    if (mode === defaultNodePaletteMode) {
        return undefined;
    }

    return [...nodePaletteColors[mode]];
}
