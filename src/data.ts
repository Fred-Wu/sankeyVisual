import powerbi from "powerbi-visuals-api";
import { persistentNodeKey } from "./persistence";
import { safeColour, readDictionary, writeDictionary } from "./validation";
import { valueFormatter } from "powerbi-visuals-utils-formattingutils";

import DataView = powerbi.DataView;
import DataViewCategoryColumn = powerbi.DataViewCategoryColumn;
import DataViewTable = powerbi.DataViewTable;
import IColorPalette = powerbi.extensibility.ISandboxExtendedColorPalette;
import ISelectionId = powerbi.visuals.ISelectionId;
import ISelectionIdBuilder = powerbi.visuals.ISelectionIdBuilder;

export interface PersistedStyle {
    color: string;
    opacity: number;
}

export interface StyleMap {
    [key: string]: PersistedStyle;
}

export interface AppliedStyleContext {
    defaultNodeColor: string;
    defaultNodeOpacity: number;
    useThemePalette: boolean;
    nodePaletteColors?: string[];
    defaultLinkColor: string;
    defaultLinkOpacity: number;
    inheritLinkColor: boolean;
    nodeStyles: StyleMap;
    linkStyles: StyleMap;
    isHighContrast: boolean;
    highContrastForeground: string;
    highContrastBackground: string;
}

export interface SankeyNodeDatum {
    id: string;
    label: string;
    layerIndex: number;
    color: string;
    opacity: number;
    incomingValue: number;
    outgoingValue: number;
    selectionIds: ISelectionId[];
    contextMenuSelectionId?: ISelectionId;
}

export interface SankeyLinkDatum {
    id: string;
    key: string;
    label: string;
    source: string;
    target: string;
    value: number;
    color: string;
    opacity: number;
    selectionIds: ISelectionId[];
    contextMenuSelectionId?: ISelectionId;
}

export interface SankeyVisualData {
    nodes: SankeyNodeDatum[];
    links: SankeyLinkDatum[];
    warnings: string[];
}

export type SelectionIdBuilderFactory = () => ISelectionIdBuilder;

interface PendingNode {
    label: string;
    layerIndex: number;
    incomingValue: number;
    outgoingValue: number;
    selectionIds: Map<string, ISelectionId>;
}

interface PendingLink {
    key: string;
    source: string;
    target: string;
    value: number;
    selectionIds: Map<string, ISelectionId>;
}

interface SankeyAccumulator {
    completenessWarnings: Set<string>;
    contributions: number;
    nodeOrder: string[];
    nodes: Map<string, PendingNode>;
    links: Map<string, PendingLink>;
    warnings: string[];
}

const supportedArrowTokens: string[] = ["->", "=>", "→"];
const maxDetailedWarnings = 10;
export const maxRenderedLinks = 1000;
export const maxInputRows = 30000;
export const maxStages = 10;
const maxContributions = 300000;
const maxCellLength = 4096;

function addCompletenessWarning(accumulator: SankeyAccumulator, warning: string): void {
    accumulator.completenessWarnings.add(warning);
}

function validCategory(value: unknown): boolean {
    return value == null || typeof value === "string" || typeof value === "boolean"
        || (typeof value === "number" && Number.isFinite(value))
        || (value instanceof Date && Number.isFinite(value.getTime()));
}

function addWarning(accumulator: SankeyAccumulator, warning: string): void {
    if (accumulator.warnings.length < maxDetailedWarnings) {
        accumulator.warnings.push(warning);
        return;
    }

    if (accumulator.warnings.length === maxDetailedWarnings) {
        accumulator.warnings.push("Additional invalid rows were skipped.");
    }
}

function createCategoryValueFormatter(
    column: powerbi.DataViewMetadataColumn,
    cultureSelector?: string,
): (value: powerbi.PrimitiveValue) => string {
    const formatter = valueFormatter.create({
        format: column.format,
        columnType: column.type,
        cultureSelector,
    });

    return (value: powerbi.PrimitiveValue): string => {
        if (value === null || value === undefined) {
            return "";
        }

        return formatter.format(value);
    };
}

function parsePairCell(input: string): Array<{ source: string; target: string }> {
    const parts = input
        .split(/[\r\n;]+/)
        .map((value: string) => value.trim())
        .filter(Boolean);

    const pairs: Array<{ source: string; target: string }> = [];

    parts.forEach((part: string) => {
        const arrowToken = supportedArrowTokens.find((token: string) => part.includes(token));
        if (!arrowToken) {
            return;
        }

        const [rawSource, rawTargets] = part.split(arrowToken, 2);
        const source = rawSource?.trim();

        if (!source || !rawTargets) {
            return;
        }

        rawTargets
            .split(/[|,]+/)
            .map((value: string) => value.trim())
            .filter(Boolean)
            .forEach((target: string) => {
                if (target !== source) {
                    pairs.push({ source, target });
                }
            });
    });

    return pairs;
}

export function buildNodeId(value: powerbi.PrimitiveValue, layerIndex: number, field: string): string {
    return JSON.stringify([layerIndex, field, value instanceof Date ? "date" : typeof value,
        value instanceof Date ? (Number.isFinite(value.getTime()) ? value.toISOString() : "invalid-date") : value]);
}

function addNodeIfMissing(
    accumulator: SankeyAccumulator,
    nodeId: string,
    label: string,
    layerIndex: number,
): void {
    if (!accumulator.nodes.has(nodeId)) {
        accumulator.nodes.set(nodeId, {
            label,
            layerIndex,
            incomingValue: 0,
            outgoingValue: 0,
            selectionIds: new Map<string, ISelectionId>(),
        });
        accumulator.nodeOrder.push(nodeId);
    }
}

function createAccumulator(): SankeyAccumulator {
    return {
        completenessWarnings: new Set(),
        contributions: 0,
        nodeOrder: [],
        nodes: new Map<string, PendingNode>(),
        links: new Map<string, PendingLink>(),
        warnings: [],
    };
}

function addSelectionId(selectionIds: Map<string, ISelectionId>, selectionId?: ISelectionId): void {
    if (!selectionId) {
        return;
    }

    selectionIds.set(selectionId.getKey(), selectionId);
}

function getSelectionArray(selectionIds: Map<string, ISelectionId>): ISelectionId[] {
    return Array.from(selectionIds.values());
}

function buildCategoricalRowSelectionId(
    selectionIdBuilderFactory: SelectionIdBuilderFactory | undefined,
    categoryColumns: DataViewCategoryColumn[],
    rowIndex: number,
): ISelectionId | undefined {
    if (!selectionIdBuilderFactory) {
        return undefined;
    }

    const availableColumns = categoryColumns.filter((column: DataViewCategoryColumn) => rowIndex < column.values.length);
    if (availableColumns.length === 0) {
        return undefined;
    }

    const selectionIdBuilder = selectionIdBuilderFactory();
    availableColumns.forEach((column: DataViewCategoryColumn) => {
        selectionIdBuilder.withCategory(column, rowIndex);
    });

    return selectionIdBuilder.createSelectionId();
}

function buildTableRowSelectionId(
    selectionIdBuilderFactory: SelectionIdBuilderFactory | undefined,
    table: DataViewTable,
    rowIndex: number,
): ISelectionId | undefined {
    if (!selectionIdBuilderFactory) {
        return undefined;
    }

    return selectionIdBuilderFactory()
        .withTable(table, rowIndex)
        .createSelectionId();
}

function addLink(
    accumulator: SankeyAccumulator,
    sourceId: string,
    sourceLabel: string,
    sourceLayerIndex: number,
    targetId: string,
    targetLabel: string,
    targetLayerIndex: number,
    value: number,
    selectionId?: ISelectionId,
): void {
    if (!sourceId || !targetId || sourceId === targetId) {
        return;
    }

    if (++accumulator.contributions > maxContributions) {
        if (accumulator.contributions === maxContributions + 1) addCompletenessWarning(accumulator, "Input processing limit reached; some flows were omitted.");
        return;
    }
    const linkKey = JSON.stringify([sourceId, targetId]);
    const currentLink = accumulator.links.get(linkKey);
    if (!currentLink && accumulator.links.size >= 10000) {
        addCompletenessWarning(accumulator, "The 10,000-flow processing limit was reached; totals are incomplete. Filter the report.");
        return;
    }
    if (![(accumulator.nodes.get(sourceId)?.outgoingValue ?? 0) + value,
        (accumulator.nodes.get(targetId)?.incomingValue ?? 0) + value,
        (currentLink?.value ?? 0) + value].every(Number.isFinite)) {
        addCompletenessWarning(accumulator, "A flow exceeded the supported numeric range and was skipped; totals are incomplete.");
        return;
    }
    addNodeIfMissing(accumulator, sourceId, sourceLabel, sourceLayerIndex);
    addNodeIfMissing(accumulator, targetId, targetLabel, targetLayerIndex);

    const sourceNode = accumulator.nodes.get(sourceId);
    const targetNode = accumulator.nodes.get(targetId);
    if (!sourceNode || !targetNode) {
        return;
    }

    addSelectionId(sourceNode.selectionIds, selectionId);
    addSelectionId(targetNode.selectionIds, selectionId);

    if (currentLink) {
        currentLink.value += value;
        addSelectionId(currentLink.selectionIds, selectionId);
    } else {
        const selectionIds = new Map<string, ISelectionId>();
        addSelectionId(selectionIds, selectionId);
        accumulator.links.set(linkKey, {
            key: linkKey,
            source: sourceId,
            target: targetId,
            value,
            selectionIds,
        });
    }

    sourceNode.outgoingValue += value;
    targetNode.incomingValue += value;
}

function addInlinePairRow(
    accumulator: SankeyAccumulator,
    pairText: string,
    field: string,
    value: number,
    rowIndex: number,
    selectionId?: ISelectionId,
): void {
    if (pairText.length > maxCellLength) {
        addWarning(accumulator, `Row ${rowIndex + 1} exceeds the category text limit and was skipped.`);
        return;
    }
    const trimmedText = pairText.trim();
    if (!trimmedText) {
        addWarning(accumulator, `Row ${rowIndex + 1} has an empty Source->Target Pair(s) value and was skipped.`);
        return;
    }

    const parsedPairs = parsePairCell(trimmedText);
    if (parsedPairs.length === 0) {
        addWarning(accumulator, `Row ${rowIndex + 1} could not be parsed. Use formats like "A -> B" or "A -> B, C".`);
        return;
    }

    if (parsedPairs.length > 100) {
        addWarning(accumulator, `Row ${rowIndex + 1} exceeds the inline connection limit and was skipped.`);
        return;
    }
    parsedPairs.forEach(({ source, target }) => addLink(
        accumulator,
        buildNodeId(source, 0, field),
        source,
        0,
        buildNodeId(target, 1, field),
        target,
        1,
        value,
        selectionId,
    ));
}

function addLayeredPairRow(
    accumulator: SankeyAccumulator,
    pairValues: string[],
    rawValues: powerbi.PrimitiveValue[],
    fields: string[],
    value: number,
    rowIndex: number,
    selectionId?: ISelectionId,
): void {
    if (pairValues.some(value => value.length > maxCellLength) || rawValues.some(value => String(value).length > maxCellLength)) {
        addWarning(accumulator, `Row ${rowIndex + 1} exceeds the category text limit and was skipped.`);
        return;
    }
    let addedEdge = false;

    for (let index = 0; index < pairValues.length - 1; index++) {
        const source = pairValues[index]?.trim() || "";
        const target = pairValues[index + 1]?.trim() || "";

        if (!source || !target) {
            continue;
        }

        addLink(
            accumulator,
            buildNodeId(rawValues[index], index, fields[index]),
            source,
            index,
            buildNodeId(rawValues[index + 1], index + 1, fields[index + 1]),
            target,
            index + 1,
            value,
            selectionId,
        );
        addedEdge = true;
    }

    if (!addedEdge) {
        addWarning(accumulator, `Row ${rowIndex + 1} needs at least two populated category values in Source->Target Pair(s).`);
    }
}

function getNodeBaseColor(nodeId: string, paletteColor: string, styles: AppliedStyleContext): string {
    if (styles.isHighContrast) {
        return styles.highContrastBackground;
    }

    if (styles.nodeStyles[persistentNodeKey(nodeId)]) {
        return styles.nodeStyles[persistentNodeKey(nodeId)].color;
    }

    if (styles.useThemePalette || styles.nodePaletteColors?.length) {
        return paletteColor;
    }

    return styles.defaultNodeColor;
}

function getNodeOpacity(nodeId: string, styles: AppliedStyleContext): number {
    if (styles.isHighContrast) {
        return 1;
    }

    if (styles.nodeStyles[persistentNodeKey(nodeId)]) {
        return clampOpacity(styles.nodeStyles[persistentNodeKey(nodeId)].opacity);
    }

    return clampOpacity(styles.defaultNodeOpacity);
}

function getLinkColor(link: PendingLink, nodeColors: Map<string, string>, styles: AppliedStyleContext): string {
    if (styles.isHighContrast) {
        return styles.highContrastForeground;
    }

    if (styles.inheritLinkColor && styles.linkStyles[link.key]) {
        return styles.linkStyles[link.key].color;
    }

    if (styles.inheritLinkColor) {
        return nodeColors.get(link.source) || styles.defaultLinkColor;
    }

    return styles.defaultLinkColor;
}

function getLinkOpacity(linkKey: string, styles: AppliedStyleContext): number {
    if (styles.isHighContrast) {
        return 0.9;
    }

    if (styles.inheritLinkColor && styles.linkStyles[linkKey]) {
        return clampOpacity(styles.linkStyles[linkKey].opacity);
    }

    return clampOpacity(styles.defaultLinkOpacity);
}

export function clampOpacity(value: number): number {
    if (!Number.isFinite(value)) {
        return 1;
    }

    return Math.max(0, Math.min(100, value)) / 100;
}

export function parseStyleMap(jsonValue: string | undefined): StyleMap {
    if (!jsonValue) {
        return {};
    }

    try {
        const parsed = readDictionary(jsonValue) as Record<string, Partial<PersistedStyle>>;
        const styleMap: StyleMap = Object.create(null);

        Object.keys(parsed || {}).forEach((key: string) => {
            const style = parsed[key];
            const color = typeof style?.color === "string" && style.color.trim().length > 0
                ? safeColour(style.color, "")
                : undefined;
            const opacity = typeof style?.opacity === "number" && Number.isFinite(style.opacity)
                ? Math.max(0, Math.min(100, style.opacity))
                : undefined;

            if (color && opacity !== undefined) {
                styleMap[key] = { color, opacity };
            }
        });

        return styleMap;
    } catch {
        return {};
    }
}

export function serializeStyleMap(styleMap: StyleMap): string {
    const sortedKeys = Object.keys(styleMap).sort((left: string, right: string) => left.localeCompare(right));
    const normalized: StyleMap = Object.create(null);

    sortedKeys.forEach((key: string) => {
        normalized[key] = {
            color: styleMap[key].color,
            opacity: Math.round(Math.max(0, Math.min(100, styleMap[key].opacity))),
        };
    });

    return writeDictionary(normalized);
}

function limitAccumulatorForRendering(accumulator: SankeyAccumulator): SankeyAccumulator {
    if (accumulator.links.size <= maxRenderedLinks) {
        return accumulator;
    }

    const retainedLinks = Array.from(accumulator.links.values())
        .sort((left: PendingLink, right: PendingLink) =>
            (right.value - left.value) || left.key.localeCompare(right.key))
        .slice(0, maxRenderedLinks);
    const limitedAccumulator = createAccumulator();

    limitedAccumulator.completenessWarnings = new Set(accumulator.completenessWarnings);
    limitedAccumulator.completenessWarnings.add(`Displaying the top ${maxRenderedLinks.toLocaleString()} of ${accumulator.links.size.toLocaleString()} aggregated flows; totals are incomplete. Filter the report.`);
    limitedAccumulator.warnings = [
        ...accumulator.warnings,
    ];

    retainedLinks.forEach((link: PendingLink) => {
        const sourceNode = accumulator.nodes.get(link.source);
        const targetNode = accumulator.nodes.get(link.target);
        if (!sourceNode || !targetNode) {
            return;
        }

        addNodeIfMissing(
            limitedAccumulator,
            link.source,
            sourceNode.label,
            sourceNode.layerIndex,
        );
        addNodeIfMissing(
            limitedAccumulator,
            link.target,
            targetNode.label,
            targetNode.layerIndex,
        );

        const limitedSourceNode = limitedAccumulator.nodes.get(link.source);
        const limitedTargetNode = limitedAccumulator.nodes.get(link.target);
        if (!limitedSourceNode || !limitedTargetNode) {
            return;
        }

        limitedAccumulator.links.set(link.key, {
            ...link,
            selectionIds: new Map<string, ISelectionId>(link.selectionIds),
        });
        limitedSourceNode.outgoingValue += link.value;
        limitedTargetNode.incomingValue += link.value;

        link.selectionIds.forEach((selectionId: ISelectionId) => {
            addSelectionId(limitedSourceNode.selectionIds, selectionId);
            addSelectionId(limitedTargetNode.selectionIds, selectionId);
        });
    });

    return limitedAccumulator;
}

function finalizeSankeyData(accumulator: SankeyAccumulator, palette: IColorPalette, styles: AppliedStyleContext): SankeyVisualData {
    const renderingAccumulator = limitAccumulatorForRendering(accumulator);
    const paletteColors = new Map<string, string>();
    if (styles.useThemePalette && !styles.isHighContrast) {
        renderingAccumulator.nodeOrder.forEach((nodeId: string) => {
            paletteColors.set(nodeId, palette.getColor(nodeId).value);
        });
    } else if (!styles.isHighContrast && styles.nodePaletteColors?.length) {
        renderingAccumulator.nodeOrder.forEach((nodeId: string, index: number) => {
            paletteColors.set(nodeId, styles.nodePaletteColors![index % styles.nodePaletteColors!.length]);
        });
    }

    const nodeColors = new Map<string, string>();
    const nodes: SankeyNodeDatum[] = renderingAccumulator.nodeOrder.map((nodeId: string) => {
        const nodeInfo = renderingAccumulator.nodes.get(nodeId) || {
            label: nodeId,
            layerIndex: 0,
            incomingValue: 0,
            outgoingValue: 0,
            selectionIds: new Map<string, ISelectionId>(),
        };
        const paletteColor = paletteColors.get(nodeId) || styles.defaultNodeColor;
        const color = safeColour(getNodeBaseColor(nodeId, paletteColor, styles));
        const selectionIds = getSelectionArray(nodeInfo.selectionIds);
        nodeColors.set(nodeId, color);

        return {
            id: nodeId,
            label: nodeInfo.label,
            layerIndex: nodeInfo.layerIndex,
            color,
            opacity: getNodeOpacity(nodeId, styles),
            incomingValue: nodeInfo.incomingValue,
            outgoingValue: nodeInfo.outgoingValue,
            selectionIds,
            contextMenuSelectionId: selectionIds.length === 1 ? selectionIds[0] : undefined,
        };
    });

    const links: SankeyLinkDatum[] = Array.from(renderingAccumulator.links.values()).map((link: PendingLink) => {
        const sourceNode = renderingAccumulator.nodes.get(link.source);
        const targetNode = renderingAccumulator.nodes.get(link.target);
        const selectionIds = getSelectionArray(link.selectionIds);

        return {
            id: link.key,
            key: link.key,
            label: `${sourceNode?.label || link.source} (L${(sourceNode?.layerIndex ?? 0) + 1}) -> ${targetNode?.label || link.target} (L${(targetNode?.layerIndex ?? 0) + 1})`,
            source: link.source,
            target: link.target,
            value: link.value,
            color: safeColour(getLinkColor(link, nodeColors, styles)),
            opacity: getLinkOpacity(link.key, styles),
            selectionIds,
            contextMenuSelectionId: selectionIds.length === 1 ? selectionIds[0] : undefined,
        };
    });

    return {
        nodes,
        links,
        warnings: [...renderingAccumulator.completenessWarnings, ...renderingAccumulator.warnings],
    };
}

function buildSankeyDataFromTable(
    table: DataViewTable | undefined,
    palette: IColorPalette,
    styles: AppliedStyleContext,
    selectionIdBuilderFactory?: SelectionIdBuilderFactory,
    cultureSelector?: string,
): SankeyVisualData | undefined {
    if (!table?.columns?.length) {
        return undefined;
    }

    const pairIndexes: number[] = [];
    let valueIndex: number | undefined;

    table.columns.forEach((column: powerbi.DataViewMetadataColumn, index: number) => {
        if (column.roles?.pairs) {
            pairIndexes.push(index);
        }

        if (column.roles?.values && valueIndex === undefined) {
            valueIndex = index;
        }
    });

    if (pairIndexes.length === 0 || valueIndex === undefined) {
        return undefined;
    }

    const accumulator = createAccumulator();
    const pairFormatters = pairIndexes.map((index: number) =>
        createCategoryValueFormatter(table.columns[index], cultureSelector));

    if (pairIndexes.length > maxStages) return { nodes: [], links: [], warnings: ["Use at most 10 category fields."] };
    if ((table.rows?.length ?? 0) >= maxInputRows) addCompletenessWarning(accumulator, "The 30,000-row limit was reached; totals may be incomplete. Filter the report to verify completeness.");
    table.rows?.slice(0, maxInputRows).forEach((row: powerbi.DataViewTableRow, rowIndex: number) => {
        const rawValue = row?.[valueIndex];
        if (typeof rawValue !== "number" || !Number.isFinite(rawValue) || rawValue <= 0) {
            addWarning(accumulator, `Row ${rowIndex + 1} has a non-positive Values entry and was skipped.`);
            return;
        }

        if (pairIndexes.some(index => !validCategory(row[index]))) {
            addWarning(accumulator, `Row ${rowIndex + 1} has an invalid category and was skipped.`);
            return;
        }
        const selectionId = buildTableRowSelectionId(selectionIdBuilderFactory, table, rowIndex);

        if (pairIndexes.length === 1) {
            addInlinePairRow(accumulator, pairFormatters[0](row[pairIndexes[0]]), table.columns[pairIndexes[0]].queryName ?? "inline", rawValue, rowIndex, selectionId);
            return;
        }

        addLayeredPairRow(
            accumulator,
            pairIndexes.map((index: number, formatterIndex: number) =>
                pairFormatters[formatterIndex](row[index])),
            pairIndexes.map(index => row[index]),
            pairIndexes.map(index => table.columns[index].queryName ?? `column:${index}`),
            rawValue,
            rowIndex,
            selectionId,
        );
    });

    return finalizeSankeyData(accumulator, palette, styles);
}

function buildSankeyDataFromCategorical(
    dataView: DataView | undefined,
    palette: IColorPalette,
    styles: AppliedStyleContext,
    selectionIdBuilderFactory?: SelectionIdBuilderFactory,
    cultureSelector?: string,
): SankeyVisualData | undefined {
    const categoryColumns: DataViewCategoryColumn[] = (dataView?.categorical?.categories || [])
        .filter((column: DataViewCategoryColumn) => column.source.roles?.pairs);
    const valueColumn = (dataView?.categorical?.values || [])
        .find((column: powerbi.DataViewValueColumn) => column.source.roles?.values)
        || dataView?.categorical?.values?.[0];

    if (categoryColumns.length === 0 || !valueColumn) {
        return undefined;
    }

    const rowCount = Math.max(...categoryColumns.map((column: DataViewCategoryColumn) => column.values.length), valueColumn.values?.length || 0);
    const accumulator = createAccumulator();
    const categoryFormatters = categoryColumns.map((column: DataViewCategoryColumn) =>
        createCategoryValueFormatter(column.source, cultureSelector));

    if (categoryColumns.length > maxStages) return { nodes: [], links: [], warnings: ["Use at most 10 category fields."] };
    if (rowCount >= maxInputRows) addCompletenessWarning(accumulator, "The 30,000-row limit was reached; totals may be incomplete. Filter the report to verify completeness.");
    for (let rowIndex = 0; rowIndex < Math.min(rowCount, maxInputRows); rowIndex++) {
        const rawValue = valueColumn.values?.[rowIndex];
        if (typeof rawValue !== "number" || !Number.isFinite(rawValue) || rawValue <= 0) {
            addWarning(accumulator, `Row ${rowIndex + 1} has a non-positive Values entry and was skipped.`);
            continue;
        }

        if (categoryColumns.some(column => !validCategory(column.values[rowIndex]))) {
            addWarning(accumulator, `Row ${rowIndex + 1} has an invalid category and was skipped.`);
            continue;
        }
        const selectionId = buildCategoricalRowSelectionId(selectionIdBuilderFactory, categoryColumns, rowIndex);

        if (categoryColumns.length === 1) {
            addInlinePairRow(
                accumulator,
                categoryFormatters[0](categoryColumns[0].values[rowIndex]),
                categoryColumns[0].source.queryName ?? "inline",
                rawValue,
                rowIndex,
                selectionId,
            );
            continue;
        }

        addLayeredPairRow(
            accumulator,
            categoryColumns.map((column: DataViewCategoryColumn, formatterIndex: number) =>
                categoryFormatters[formatterIndex](column.values[rowIndex])),
            categoryColumns.map(column => column.values[rowIndex]),
            categoryColumns.map((column, index) => column.source.queryName ?? `column:${index}`),
            rawValue,
            rowIndex,
            selectionId,
        );
    }

    return finalizeSankeyData(accumulator, palette, styles);
}

export function buildSankeyData(
    dataView: DataView | undefined,
    palette: IColorPalette,
    styles: AppliedStyleContext,
    selectionIdBuilderFactory?: SelectionIdBuilderFactory,
    cultureSelector?: string,
): SankeyVisualData {
    const columns = dataView?.metadata?.columns ?? [];
    if (columns.filter(column => column.roles?.values).length > 1) {
        return { nodes: [], links: [], warnings: ["Use a single Values measure."] };
    }
    if (columns.some(column => (column.queryName?.length ?? 0) > maxCellLength)) {
        return { nodes: [], links: [], warnings: ["A field identifier exceeds the supported length."] };
    }
    const categoricalData = buildSankeyDataFromCategorical(
        dataView,
        palette,
        styles,
        selectionIdBuilderFactory,
        cultureSelector,
    );
    if (categoricalData) {
        if (dataView?.metadata?.segment) categoricalData.warnings.unshift("Power BI supplied partial data; totals are incomplete. Filter the report to show fewer rows.");
        return categoricalData;
    }

    const tableData = buildSankeyDataFromTable(
        dataView?.table,
        palette,
        styles,
        selectionIdBuilderFactory,
        cultureSelector,
    );
    if (tableData) {
        if (dataView?.metadata?.segment) tableData.warnings.unshift("Power BI supplied partial data; totals are incomplete. Filter the report to show fewer rows.");
        return tableData;
    }

    const categoryColumn: DataViewCategoryColumn | undefined = dataView?.categorical?.categories?.[0];
    const valueColumn = dataView?.categorical?.values?.[0];

    if (!categoryColumn || !valueColumn) {
        return {
            nodes: [],
            links: [],
            warnings: [],
        };
    }

    const accumulator = createAccumulator();
    const categoryFormatter = createCategoryValueFormatter(categoryColumn.source, cultureSelector);

    if (categoryColumn.values.length >= maxInputRows) addCompletenessWarning(accumulator, "The 30,000-row limit was reached; totals may be incomplete.");
    categoryColumn.values.slice(0, maxInputRows).forEach((rawPair: powerbi.PrimitiveValue, index: number) => {
        const rawValue = valueColumn.values?.[index];

        if (typeof rawValue !== "number" || !Number.isFinite(rawValue) || rawValue <= 0) {
            addWarning(accumulator, `Row ${index + 1} has a non-positive Values entry and was skipped.`);
            return;
        }

        if (!validCategory(rawPair)) {
            addWarning(accumulator, `Row ${index + 1} has an invalid category and was skipped.`);
            return;
        }
        addInlinePairRow(
            accumulator,
            categoryFormatter(rawPair),
            categoryColumn.source.queryName ?? "inline",
            rawValue,
            index,
            buildCategoricalRowSelectionId(selectionIdBuilderFactory, [categoryColumn], index),
        );
    });

    return finalizeSankeyData(accumulator, palette, styles);
}
