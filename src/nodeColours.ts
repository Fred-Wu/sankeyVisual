import powerbi from "powerbi-visuals-api";
import { parseStyleMap, StyleMap } from "./data";
import { defaultNodePaletteMode, isNodePaletteMode, NodePaletteMode } from "./palettes";
import { readDictionary, safeColour, validKey, maxStateEntries } from "./validation";

import { persistentNodeKey, isPersistentNodeKey } from "./persistence";

type PaletteState = { mode: NodePaletteMode; revision: number; keyVersion?: number };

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

    private retainedIds = new Set<string>();

    public selector(nodeId: string): powerbi.data.Selector | undefined {
        const id = JSON.stringify([this.state?.revision ?? 0, persistentNodeKey(nodeId)]);
        return this.retainedIds.has(id) || this.retainedIds.size < maxStateEntries ? { id } : undefined;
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
        const upgradingKeys = saved?.keyVersion !== 1;
        const rawMode = objects?.defaultNodes?.paletteMode;
        const legacyReportPalette = migrating && objects?.defaultNodes?.useThemePalette === true;
        const mode = legacyReportPalette ? defaultNodePaletteMode
            : typeof rawMode === "string" && isNodePaletteMode(rawMode) ? rawMode
                : defaultNodePaletteMode;
        const changed = previous !== undefined && previous.mode !== mode;
        this.state = { mode, keyVersion: 1, revision: changed ? ((previous?.revision ?? 0) + 1) % Number.MAX_SAFE_INTEGER : previous?.revision ?? 0 };

        const instances = objects?.defaultNodes?.$instances ?? {};
        // Reset must include malformed and overflow selectors, even before cleanup is applied.
        this.instanceIds = Object.keys(instances);
        this.retainedIds.clear();
        const styles: StyleMap = Object.create(null);
        const merge: powerbi.VisualObjectInstance[] = [];
        const remove: powerbi.VisualObjectInstance[] = [];
        const retain = (nodeId: string, style: { color: string; opacity: number }): boolean => {
            const key = persistentNodeKey(nodeId);
            const id = JSON.stringify([this.state.revision, key]);
            if (!this.retainedIds.has(id) && this.retainedIds.size >= maxStateEntries) return false;
            this.retainedIds.add(id);
            styles[key] = style;
            return true;
        };
        if (migrating) {
            for (const [key, style] of Object.entries(parseStyleMap(objects?.persistedState?.nodeStyleMap as string))) {
                retain(key, style);
            }
        }
        for (const id of this.instanceIds) {
            let keep = false;
            try {
                const identifier = JSON.parse(id);
                if (Array.isArray(identifier) && identifier.length === 2) {
                    const [revision, nodeId] = identifier;
                    const instance = instances[id];
                    const color = safeColour((instance?.fill as powerbi.Fill)?.solid?.color, "");
                    const opacity = instance?.opacity;
                    if (revision === this.state.revision && typeof nodeId === "string"
                        && validKey(nodeId) && color && !changed) {
                        const accepted = retain(nodeId, { color, opacity: typeof opacity === "number" && Number.isFinite(opacity)
                            ? Math.max(0, Math.min(100, opacity)) : 90 });
                        keep = accepted && isPersistentNodeKey(nodeId);
                    }
                }
            } catch {
                // Remove damaged selectors instead of retaining unreachable stored data.
            }
            if (!keep) remove.push({ objectName: "defaultNodes", selector: { id }, properties: {} });
        }
        for (const [key, style] of Object.entries(styles)) {
            const selector = this.selector(key);
            if (!instances[(selector as { id: string }).id]) {
                merge.push({ objectName: "defaultNodes", selector,
                    properties: { fill: { solid: { color: style.color } }, opacity: style.opacity } });
            }
        }
        if (upgradingKeys || saved?.mode !== mode || saved?.revision !== this.state.revision) {
            merge.push({
                objectName: "persistedState", selector: undefined,
                properties: {
                    paletteState: JSON.stringify(this.state),
                    nodeStyleMap: "{}", linkStyleMap: "{}", nodeFormatSyncState: "", linkFormatSyncState: "",
                    selectedNodeName: "", selectedLinkName: "",
                },
            });
            if (rawMode !== mode) merge.push({ objectName: "defaultNodes", selector: undefined, properties: { paletteMode: mode } });
        }
        if (merge.length || remove.length) persist({ merge, remove });
        this.instanceIds = [...new Set([...this.instanceIds, ...this.retainedIds])];
        return { mode, styles };
    }
}
