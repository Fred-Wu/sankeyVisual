import powerbi from "powerbi-visuals-api";
import { parseStyleMap, StyleMap } from "./data";
import { defaultNodePaletteMode, isNodePaletteMode, NodePaletteMode } from "./palettes";
import { readDictionary, safeColour, validKey, maxStateEntries, maxKeyLength } from "./validation";

type PaletteState = { mode: NodePaletteMode; revision: number };

function readPaletteState(value: unknown): PaletteState | undefined {
    try {
        const state = readDictionary(value) as Partial<PaletteState>;
        return state && isNodePaletteMode(state.mode) && Number.isSafeInteger(state.revision) && state.revision >= 0
            ? state as PaletteState : undefined;
    } catch {
        return undefined;
    }
}

/** Node-specific format properties never share the colour control's storage. */
export class NodeColours {
    private state?: PaletteState;
    private instanceIds: string[] = [];

    public selector(nodeId: string): powerbi.data.Selector {
        return { id: JSON.stringify([this.state?.revision ?? 0, nodeId]) };
    }

    public resetDescriptors(): powerbi.visuals.FormattingDescriptor[] {
        return this.instanceIds.flatMap(id => ["fill", "opacity"].map(propertyName => ({
            objectName: "defaultNodes", propertyName, selector: { id },
        })));
    }

    public update(dataView: powerbi.DataView | undefined, persist: (changes: powerbi.VisualObjectInstancesToPersist) => void): {
        mode: NodePaletteMode; styles: StyleMap;
    } {
        if (!dataView) return { mode: this.state?.mode ?? defaultNodePaletteMode, styles: {} };
        const objects = dataView?.metadata?.objects;
        const saved = readPaletteState(objects?.persistedState?.paletteState);
        const previous = saved;
        const migrating = !previous;
        const rawMode = objects?.defaultNodes?.paletteMode;
        const legacyReportPalette = migrating && objects?.defaultNodes?.useThemePalette === true;
        const mode = legacyReportPalette ? defaultNodePaletteMode
            : typeof rawMode === "string" && isNodePaletteMode(rawMode) ? rawMode
                : defaultNodePaletteMode;
        const changed = previous !== undefined && previous.mode !== mode;
        this.state = { mode, revision: changed ? ((previous?.revision ?? 0) + 1) % Number.MAX_SAFE_INTEGER : previous?.revision ?? 0 };

        const instances = objects?.defaultNodes?.$instances ?? {};
        this.instanceIds = Object.keys(instances).filter(id => id.length <= maxKeyLength + 64).slice(0, maxStateEntries);
        const styles: StyleMap = migrating
            ? parseStyleMap(objects?.persistedState?.nodeStyleMap as string | undefined) : Object.create(null);
        for (const id of this.instanceIds) {
            try {
                const identifier = JSON.parse(id);
                if (!Array.isArray(identifier) || identifier.length !== 2) continue;
                const [revision, nodeId] = identifier;
                if (revision !== this.state.revision || typeof nodeId !== "string" || !validKey(nodeId)) continue;
                const fill = instances[id].fill as powerbi.Fill | undefined;
                const color = safeColour(fill?.solid?.color, "");
                const opacity = instances[id].opacity;
                if (typeof color === "string" && color.trim()) {
                    styles[nodeId] = { color, opacity: typeof opacity === "number" && Number.isFinite(opacity)
                        ? Math.max(0, Math.min(100, opacity)) : 90 };
                }
            } catch {
                // Ignore unknown or damaged instance identifiers from older reports.
            }
        }

        if (saved?.mode !== mode || saved?.revision !== this.state.revision) {
            const merge: powerbi.VisualObjectInstance[] = [{
                objectName: "persistedState", selector: undefined,
                properties: {
                    paletteState: JSON.stringify(this.state),
                    nodeStyleMap: "{}", linkStyleMap: "{}", nodeFormatSyncState: "", linkFormatSyncState: "", selectedLinkName: "",
                },
            }];
            if (rawMode !== mode) {
                merge.push({ objectName: "defaultNodes", selector: undefined, properties: { paletteMode: mode } });
            }
            if (migrating) {
                for (const [nodeId, style] of Object.entries(styles)) {
                    const selector = this.selector(nodeId);
                    merge.push({ objectName: "defaultNodes", selector,
                        properties: { fill: { solid: { color: style.color } }, opacity: style.opacity } });
                    this.instanceIds.push((selector as { id: string }).id);
                }
            }
            persist({ merge, ...(changed ? { remove: Object.keys(instances).map(id => ({
                objectName: "defaultNodes", selector: { id }, properties: {},
            })) } : {}) });
        }
        return { mode, styles };
    }
}
