/*
*  Power BI Visual CLI
*
*  Copyright (c) Microsoft Corporation
*  All rights reserved.
*  MIT License
*
*  Permission is hereby granted, free of charge, to any person obtaining a copy
*  of this software and associated documentation files (the ""Software""), to deal
*  in the Software without restriction, including without limitation the rights
*  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
*  copies of the Software, and to permit persons to whom the Software is
*  furnished to do so, subject to the following conditions:
*
*  The above copyright notice and this permission notice shall be included in
*  all copies or substantial portions of the Software.
*
*  THE SOFTWARE IS PROVIDED *AS IS*, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
*  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
*  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
*  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
*  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
*  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
*  THE SOFTWARE.
*/
"use strict";

import powerbi from "powerbi-visuals-api";
import { persistentNodeKey } from "./persistence";
import { sankey, sankeyLinkHorizontal } from "d3-sankey";
import type { SankeyGraph, SankeyLayout } from "d3-sankey";
import { FormattingSettingsService } from "powerbi-visuals-utils-formattingmodel";
import { valueFormatter } from "powerbi-visuals-utils-formattingutils";
import "./../style/visual.less";

import IVisual = powerbi.extensibility.visual.IVisual;
import VisualConstructorOptions = powerbi.extensibility.visual.VisualConstructorOptions;
import VisualUpdateOptions = powerbi.extensibility.visual.VisualUpdateOptions;
import IVisualHost = powerbi.extensibility.visual.IVisualHost;
import IVisualEventService = powerbi.extensibility.IVisualEventService;
import IViewport = powerbi.IViewport;
import ISelectionManager = powerbi.extensibility.ISelectionManager;
import ISelectionId = powerbi.visuals.ISelectionId;

import {
    AppliedStyleContext,
    buildSankeyData,
    PersistedStyle,
    SankeyVisualData,
    StyleMap,
} from "./data";
import { defaultNodePaletteMode, getNodePaletteColors, NodePaletteMode } from "./palettes";
import { NodeColours } from "./nodeColours";
import { VisualFormattingSettingsModel } from "./settings";
import { alignByInputOrder } from "./layout";
import { safeColour, finiteSetting, readDictionary, writeDictionary, maxStateEntries } from "./validation";

type VisualNode = {
    id: string;
    label: string;
    layerIndex: number;
    color: string;
    opacity: number;
    incomingValue: number;
    outgoingValue: number;
    selectionIds: ISelectionId[];
    contextMenuSelectionId?: ISelectionId;
    value?: number;
    x0?: number;
    x1?: number;
    y0?: number;
    y1?: number;
};

type VisualLink = {
    id: string;
    key: string;
    label: string;
    source: string | VisualNode;
    target: string | VisualNode;
    value: number;
    color: string;
    opacity: number;
    selectionIds: ISelectionId[];
    contextMenuSelectionId?: ISelectionId;
    width?: number;
    y0?: number;
    y1?: number;
};

const svgNamespace = "http://www.w3.org/2000/svg";
const layerSuffixPattern = /\s+\(L\d+\)$/;
const dragStartThreshold = 1;
const nodePositionPrecision = 10000;

type DragBounds = {
    left: number;
    top: number;
    right: number;
    bottom: number;
};

type Point = {
    x: number;
    y: number;
};

type NodePosition = {
    x?: number;
    y?: number;
};

type ZoomState = {
    scale: number;
    translateX: number;
    translateY: number;
};

type FormatTargetState = {
    key: string;
    label: string;
    style: PersistedStyle;
    showStyleControls: boolean;
    showFillControl: boolean;
};

type NodePositionMap = Record<string, NodePosition>;
type GraphNode = SankeyGraph<VisualNode, VisualLink>["nodes"][number];
type GraphLink = SankeyGraph<VisualNode, VisualLink>["links"][number];
type SankeyGenerator = SankeyLayout<SankeyGraph<VisualNode, VisualLink>, VisualNode, VisualLink>;
type RgbColor = { r: number; g: number; b: number };
type TooltipItem = {
    displayName: string;
    value: string;
    color?: string;
    header?: string;
    opacity?: string;
};

const noNodeSelectionFormatKey = "__no_node_selection__";
const defaultLinkOpacity = 45;
const minZoomScale = 1;
const maxZoomScale = 5;
const wheelZoomSensitivity = 0.0015;
const defaultNodeStyle: PersistedStyle = {
    color: "#4e79a7",
    opacity: 90,
};

function createSvgElement<T extends keyof SVGElementTagNameMap>(tagName: T): SVGElementTagNameMap[T] {
    return document.createElementNS(svgNamespace, tagName);
}

function setAttributes(element: Element, attributes: Record<string, string | number>): void {
    Object.keys(attributes).forEach((key: string) => {
        const value = attributes[key];
        element.setAttribute(key, (key === "fill" || key === "stroke") && value !== "none"
            ? safeColour(value) : String(value));
    });
}

function clamp(value: number, minValue: number, maxValue: number): number {
    return Math.max(minValue, Math.min(maxValue, value));
}

function isFiniteNumber(value: number | undefined): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function parseColor(color: string): RgbColor | undefined {
    const hexMatch = color.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hexMatch) {
        const hexValue = hexMatch[1];
        const expandedHex = hexValue.length === 3
            ? hexValue.split("").map((value: string) => `${value}${value}`).join("")
            : hexValue;

        return {
            r: Number.parseInt(expandedHex.slice(0, 2), 16),
            g: Number.parseInt(expandedHex.slice(2, 4), 16),
            b: Number.parseInt(expandedHex.slice(4, 6), 16),
        };
    }

    const rgbMatch = color.trim().match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*[\d.]+\s*)?\)$/i);
    if (rgbMatch) {
        return {
            r: clamp(Math.round(Number(rgbMatch[1])), 0, 255),
            g: clamp(Math.round(Number(rgbMatch[2])), 0, 255),
            b: clamp(Math.round(Number(rgbMatch[3])), 0, 255),
        };
    }

    return undefined;
}

function toRgbString(color: RgbColor): string {
    return `rgb(${color.r}, ${color.g}, ${color.b})`;
}

function mixWithWhite(color: string, intensity: number): string {
    const parsedColor = parseColor(color);
    if (!parsedColor) {
        return safeColour(color);
    }

    const mixRatio = clamp(intensity, 0, 1);
    return toRgbString({
        r: Math.round(parsedColor.r + ((255 - parsedColor.r) * mixRatio)),
        g: Math.round(parsedColor.g + ((255 - parsedColor.g) * mixRatio)),
        b: Math.round(parsedColor.b + ((255 - parsedColor.b) * mixRatio)),
    });
}

function clampNodeToBounds(node: GraphNode, bounds: DragBounds): void {
    const nodeWidth = Math.max(1, (node.x1 || bounds.left) - (node.x0 || bounds.left));
    const nodeHeight = Math.max(0, (node.y1 ?? bounds.top) - (node.y0 ?? bounds.top));
    const nextX0 = clamp(node.x0 || bounds.left, bounds.left, bounds.right - nodeWidth);
    const nextY0 = clamp(node.y0 || bounds.top, bounds.top, bounds.bottom - nodeHeight);

    node.x0 = nextX0;
    node.x1 = nextX0 + nodeWidth;
    node.y0 = nextY0;
    node.y1 = nextY0 + nodeHeight;
}

export class Visual implements IVisual {
    private readonly host: IVisualHost;
    private readonly allowInteractions: boolean;
    private canPersistFormatting = false;
    private readonly events: IVisualEventService;
    private readonly selectionManager: ISelectionManager;
    private readonly root: HTMLDivElement;
    private readonly surface: HTMLDivElement;
    private readonly svg: SVGSVGElement;
    private readonly overlay: HTMLDivElement;
    private readonly landingPage: HTMLDivElement;
    private readonly warning: HTMLDivElement;
    private readonly formattingSettingsService: FormattingSettingsService;

    private readonly nodeColours = new NodeColours();
    private formattingSettings = new VisualFormattingSettingsModel();
    private cancelGesture?: () => void;
    private destroyed = false;
    private dataWarnings: string[] = [];
    private modelValueFormatter: valueFormatter.IValueFormatter;
    private percentageValueFormatter: valueFormatter.IValueFormatter;
    private suppressClickSelection: boolean = false;
    private hoveredLinkKey?: string;
    private focusedNodeId?: string;
    private selectedRowKeys = new Set<string>();
    private selectionCache = new WeakMap<ISelectionId[], { keys: Set<string>; selected: boolean }>();
    private refreshSelection?: () => void;
    private pendingSelectedNodeName?: string;
    private currentViewport?: IViewport;
    private currentGraphViewport?: SVGGElement;
    private zoomState: ZoomState = {
        scale: minZoomScale,
        translateX: 0,
        translateY: 0,
    };

    constructor(options: VisualConstructorOptions) {
        this.host = options.host;
        this.allowInteractions = this.host.hostCapabilities?.allowInteractions !== false;
        this.events = options.host.eventService;
        this.selectionManager = this.host.createSelectionManager();
        this.selectionManager.registerOnSelectCallback(() => this.syncSelection());
        this.formattingSettingsService = new FormattingSettingsService();
        this.modelValueFormatter = valueFormatter.create({
            cultureSelector: this.host.locale,
        });
        this.percentageValueFormatter = valueFormatter.create({
            format: "0%",
            precision: 2,
            cultureSelector: this.host.locale,
        });

        this.root = document.createElement("div");
        this.root.className = "sankey-root";
        this.root.classList.toggle("is-interactive", this.allowInteractions);

        this.surface = document.createElement("div");
        this.surface.className = "sankey-surface";

        this.svg = createSvgElement("svg");
        this.svg.classList.add("sankey-svg");

        this.overlay = document.createElement("div");
        this.overlay.className = "sankey-overlay";

        this.landingPage = document.createElement("div");
        this.landingPage.className = "sankey-landing";

        const landingTitle = document.createElement("div");
        landingTitle.className = "sankey-landing-title";
        landingTitle.textContent = "Build a Sankey from source and target pairs";

        const landingBody = document.createElement("div");
        landingBody.className = "sankey-landing-body";
        landingBody.textContent = "Add one or more Source->Target Pair(s) fields and a single Values measure.";

        const landingHint = document.createElement("div");
        landingHint.className = "sankey-landing-hint";
        landingHint.textContent = "Examples: A -> B, A -> B, C, or A -> B; B -> D";

        this.landingPage.appendChild(landingTitle);
        this.landingPage.appendChild(landingBody);
        this.landingPage.appendChild(landingHint);

        this.warning = document.createElement("div");
        this.warning.className = "sankey-warning";
        this.warning.setAttribute("role", "status");
        this.warning.setAttribute("aria-live", "polite");

        this.overlay.appendChild(this.landingPage);
        this.overlay.appendChild(this.warning);
        this.svg.addEventListener("click", () => {
            if (!this.allowInteractions) {
                return;
            }

            if (this.suppressClickSelection) {
                this.suppressClickSelection = false;
                return;
            }

            this.clearSelection();
        });
        this.svg.addEventListener("contextmenu", (event: MouseEvent) => {
            event.preventDefault();
            this.showContextMenu(undefined, event);
        });
        this.svg.addEventListener("wheel", (event: WheelEvent) => {
            this.handleWheelZoom(event);
        }, { passive: false });
        this.svg.addEventListener("pointerdown", (event: PointerEvent) => {
            if (event.target !== this.svg) {
                return;
            }

            this.startViewportPan(event);
        });
        this.svg.addEventListener("keydown", (event: KeyboardEvent) => {
            const targets = Array.from(this.svg.querySelectorAll<SVGGraphicsElement>("[data-focus-key]"));
            const index = targets.indexOf(document.activeElement as SVGGraphicsElement);
            if (index < 0 || !["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? 0 : event.key === "End" ? targets.length - 1
                : (index + (event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1) + targets.length) % targets.length;
            targets[next].focus();
        });
        this.svg.addEventListener("focusin", (event: FocusEvent) => {
            const target = event.target as SVGGraphicsElement;
            if (!target.hasAttribute("data-focus-key")) return;
            for (const element of Array.from(this.svg.querySelectorAll("[data-focus-key]"))) element.setAttribute("tabindex", element === target ? "0" : "-1");
            // Bring keyboard focus back into view after zooming or panning.
            const bounds = target.getBoundingClientRect();
            const viewport = this.svg.getBoundingClientRect();
            if (bounds.left < viewport.left || bounds.right > viewport.right || bounds.top < viewport.top || bounds.bottom > viewport.bottom) {
                this.zoomState = { scale: 1, translateX: 0, translateY: 0 };
                this.applyGraphViewportTransform();
            }
        });

        const controls = document.createElement("div");
        controls.className = "sankey-zoom-controls";
        for (const [label, scale] of [["Zoom in", 1.5], ["Zoom out", 1 / 1.5], ["Reset zoom", 0]] as const) {
            const button = document.createElement("button");
            button.textContent = label;
            button.disabled = !this.allowInteractions;
            button.addEventListener("click", () => {
                const bounds = this.svg.getBoundingClientRect();
                this.zoomTo(scale ? this.zoomState.scale * scale : 1, bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
            });
            controls.appendChild(button);
        }
        this.surface.appendChild(controls);

        this.surface.appendChild(this.svg);
        this.surface.appendChild(this.overlay);
        this.root.appendChild(this.surface);
        options.element.appendChild(this.root);
    }

    public update(options: VisualUpdateOptions): void {
        if (this.destroyed) return;
        // Interaction permission also applies to report readers. Only an explicit
        // editing view permits writes; missing or unknown modes remain read-only.
        this.canPersistFormatting = this.allowInteractions
            && (options.viewMode === powerbi.ViewMode.Edit || options.viewMode === powerbi.ViewMode.InFocusEdit);
        this.cancelGesture?.();
        this.events.renderingStarted(options);

        try {
            const dataView = options.dataViews?.[0];

            this.formattingSettings = this.formattingSettingsService.populateFormattingSettingsModel(
                VisualFormattingSettingsModel,
                dataView,
            );
            this.configureValueFormatters(dataView);

            const colours = this.nodeColours.update(dataView, changes => {
                this.persistProperties(changes);
            });
            this.formattingSettings.defaultNodes.paletteMode.value = colours.mode;
            const nodePositionMap = this.parseNodePositionMap(this.formattingSettings.persistedState.nodePositionMap.value);
            const storedPositions = this.formattingSettings.persistedState.nodePositionMap.value;
            const normalisedPositions = this.serializeNodePositionMap(nodePositionMap);
            if (storedPositions && storedPositions !== normalisedPositions) {
                this.persistProperties({ merge: [{ objectName: "persistedState", selector: undefined,
                    properties: { nodePositionMap: normalisedPositions } }] });
            }
            const persistedSelectedNodeName = this.pendingSelectedNodeName ?? "";
            const hasAssignedFields = Boolean(dataView?.metadata?.columns?.length);
            const styleContext = this.buildAppliedStyleContext(colours.styles, colours.mode);
            const visualData = buildSankeyData(
                dataView,
                this.host.colorPalette,
                styleContext,
                this.host.createSelectionIdBuilder.bind(this.host),
                this.host.locale,
            );

            this.dataWarnings = visualData.warnings;
            const activeNodeTargetName = this.getActiveNodeTargetName(
                visualData,
                persistedSelectedNodeName,
            );
            const nodeTarget = this.getNodeFormatTarget(visualData, activeNodeTargetName);
            this.formattingSettings.prepareFormattingState({
                nodeTargetName: nodeTarget.label,
                nodeTargetStyle: nodeTarget.style,
                nodeColourSelector: activeNodeTargetName ? this.nodeColours.selector(activeNodeTargetName) : undefined,
                showNodeStyleControls: nodeTarget.showStyleControls && Boolean(activeNodeTargetName && this.nodeColours.selector(activeNodeTargetName)),
                showNodeFillControl: nodeTarget.showFillControl && Boolean(activeNodeTargetName && this.nodeColours.selector(activeNodeTargetName)),
            });

            if (activeNodeTargetName && !this.nodeColours.selector(activeNodeTargetName)) {
                visualData.warnings.push("The 2,000-node colour override limit was reached. Reset Node Format to customise more nodes.");
            }
            const focusKey = this.svg.contains(document.activeElement)
                ? document.activeElement?.getAttribute("data-focus-key") : undefined;
            this.refreshSelection = undefined;
            this.syncSelection();
            this.render(
                options.viewport,
                visualData,
                nodePositionMap,
                hasAssignedFields,
                activeNodeTargetName,
            );
            if (focusKey) {
                const target = Array.from(this.svg.querySelectorAll<SVGGraphicsElement>("[data-focus-key]"))
                    .find(element => element.getAttribute("data-focus-key") === focusKey);
                (target ?? this.svg).focus({ preventScroll: true });
            }

            this.events.renderingFinished(options);
        } catch (error) {
            this.host.eventService.renderingFailed(options, String(error));
            this.refreshSelection = undefined;
            this.currentGraphViewport = undefined;
            this.svg.replaceChildren();
            this.hideLandingPage();
            this.renderMessage("Unable to render these flows. Check the data and formatting, then try again.");
        }
    }

    public destroy(): void {
        this.destroyed = true;
        this.cancelGesture?.();
        this.refreshSelection = undefined;
        this.currentGraphViewport = undefined;
        this.selectionManager.registerOnSelectCallback(() => undefined);
        this.hideTooltip();
        this.root.remove();
    }

    public getFormattingModel(): powerbi.visuals.FormattingModel {
        const formattingModel = this.formattingSettingsService.buildFormattingModel(this.formattingSettings);
        this.addPersistedStateResetDescriptors(formattingModel);
        return formattingModel;
    }

    private buildAppliedStyleContext(
        nodeStyleMap: StyleMap,
        paletteMode: NodePaletteMode,
    ): AppliedStyleContext {
        const colorPalette = this.host.colorPalette;

        return {
            defaultNodeColor: defaultNodeStyle.color,
            defaultNodeOpacity: defaultNodeStyle.opacity,
            useThemePalette: paletteMode === defaultNodePaletteMode,
            nodePaletteColors: getNodePaletteColors(paletteMode),
            defaultLinkColor: defaultNodeStyle.color,
            defaultLinkOpacity,
            inheritLinkColor: true,
            nodeStyles: nodeStyleMap,
            linkStyles: {},
            isHighContrast: colorPalette.isHighContrast,
            highContrastForeground: safeColour(colorPalette.foreground.value, "#000000"),
            highContrastBackground: safeColour(colorPalette.background.value, "#ffffff"),
        };
    }

    private configureValueFormatters(dataView: powerbi.DataView | undefined): void {
        const valueColumn = dataView?.metadata?.columns?.find(
            (column: powerbi.DataViewMetadataColumn) => column.roles?.values,
        );
        const decimalPlaces = Math.max(
            0,
            Math.round(finiteSetting(this.formattingSettings.valueFormatting.decimalPlaces.value, 2, 0, 6)),
        );

        this.modelValueFormatter = valueFormatter.create({
            format: valueColumn?.format,
            columnType: valueColumn?.type,
            cultureSelector: this.host.locale,
        });
        this.percentageValueFormatter = valueFormatter.create({
            format: decimalPlaces === 0 ? "0%" : `0.${"0".repeat(decimalPlaces)}%`,
            precision: decimalPlaces,
            cultureSelector: this.host.locale,
        });
    }

    private render(
        viewport: IViewport,
        visualData: SankeyVisualData,
        nodePositionMap: NodePositionMap,
        hasAssignedFields: boolean,
        selectedNodeName?: string,
    ): void {
        viewport = { width: finiteSetting(viewport.width, 0, 0, 100000), height: finiteSetting(viewport.height, 0, 0, 100000) };
        this.currentViewport = viewport;
        this.root.classList.toggle("high-contrast", this.host.colorPalette.isHighContrast);
        this.root.style.setProperty("--sankey-foreground", safeColour(this.host.colorPalette.foreground.value, "#000000"));
        this.root.style.setProperty("--sankey-background", safeColour(this.host.colorPalette.background.value, "#ffffff"));
        this.surface.style.width = `${viewport.width}px`;
        this.surface.style.height = `${viewport.height}px`;
        this.hoveredLinkKey = undefined;
        this.focusedNodeId = undefined;
        this.hideTooltip();
        this.hideLandingPage();
        this.svg.replaceChildren();
        this.currentGraphViewport = undefined;

        setAttributes(this.svg, {
            width: viewport.width,
            height: viewport.height,
            viewBox: `0 0 ${viewport.width} ${viewport.height}`,
            role: "group",
            "aria-label": "Sankey diagram",
            tabindex: -1,
        });
        this.normalizeZoomState(viewport);
        this.applyGraphViewportTransform();

        if (viewport.width < 180 || viewport.height < 140) {
            this.renderMessage("Resize the visual to render the Sankey diagram.");
            return;
        }

        if (!hasAssignedFields) {
            this.showLandingPage();
            return;
        }

        if (visualData.nodes.length === 0 || visualData.links.length === 0) {
            this.renderMessage("No valid Sankey flows were found. Use Source->Target Pair(s) values like A -> B and positive numeric Values.");
            this.renderWarnings(visualData.warnings);
            return;
        }

        this.renderWarnings(visualData.warnings);

        const margin = {
            top: 20,
            right: 80,
            bottom: 32,
            left: 80,
        };

        const layoutWidth = Math.max(1, viewport.width - margin.left - margin.right);
        const layoutHeight = Math.max(1, viewport.height - margin.top - margin.bottom);
        const layoutTop = margin.top;
        const layoutBottom = margin.top + layoutHeight;
        const dragBounds: DragBounds = {
            left: margin.left,
            top: layoutTop,
            right: margin.left + layoutWidth,
            bottom: layoutBottom,
        };

        const columns = Math.max(...visualData.nodes.map(node => node.layerIndex)) + 1;
        const maxNodeWidth = (layoutWidth - (columns - 1) * 12) / columns;
        if (maxNodeWidth < 8) {
            this.renderMessage("Resize the visual to give each Sankey stage enough horizontal space.");
            return;
        }
        const counts = new Map<number, number>();
        visualData.nodes.forEach(node => counts.set(node.layerIndex, (counts.get(node.layerIndex) ?? 0) + 1));
        const largestColumn = Math.max(...counts.values());
        if (largestColumn * 4 + (largestColumn - 1) * 2 > layoutHeight) {
            this.renderMessage("Too many nodes for this visual size. Filter the data or increase the visual height.");
            return;
        }
        const maxPadding = largestColumn > 1 ? (layoutHeight - largestColumn * 4) / (largestColumn - 1) : 80;
        const sankeyLayout: SankeyGenerator = sankey<VisualNode, VisualLink>()
            .nodeId((node: VisualNode) => node.id)
            .nodeAlign(alignByInputOrder)
            .nodeSort(null)
            .linkSort(null)
            .nodeWidth(Math.min(maxNodeWidth, finiteSetting(this.formattingSettings.layout.nodeWidth.value, 18, 8, 48)))
            .nodePadding(Math.min(maxPadding, finiteSetting(this.formattingSettings.layout.nodePadding.value, 18, 4, 80)))
            .extent([
                [dragBounds.left, dragBounds.top],
                [dragBounds.right, dragBounds.bottom],
            ]);

        const maxValue = Math.max(...visualData.links.map(link => link.value));
        if (visualData.links.some(link => link.value / maxValue < 1e-12)) {
            this.renderMessage("Flow values differ too greatly to lay out reliably. Filter or rescale the data.");
            return;
        }
        const sankeyGraph = sankeyLayout({
            nodes: visualData.nodes.map((node: VisualNode) => ({ ...node })),
            links: visualData.links.map((link: VisualLink) => ({ ...link, value: link.value / maxValue })),
        });
        sankeyGraph.links.forEach((link, index) => { link.value = visualData.links[index].value; });
        sankeyGraph.nodes.forEach(node => { node.value = Math.max(node.incomingValue, node.outgoingValue); });
        if (sankeyGraph.nodes.some(node => ![node.x0, node.x1, node.y0, node.y1].every(Number.isFinite))) {
            throw new Error("Non-finite layout coordinates");
        }

        this.applyPersistedNodePositions(sankeyGraph, nodePositionMap, dragBounds);
        sankeyLayout.update(sankeyGraph);

        const graphViewport = createSvgElement("g");
        graphViewport.classList.add("sankey-graph-viewport");
        this.svg.appendChild(graphViewport);
        this.currentGraphViewport = graphViewport;
        this.applyGraphViewportTransform();

        const linkGroup = createSvgElement("g");
        linkGroup.classList.add("sankey-links");
        graphViewport.appendChild(linkGroup);

        const linkLabelGroup = createSvgElement("g");
        linkLabelGroup.classList.add("sankey-link-labels");
        graphViewport.appendChild(linkLabelGroup);

        const selectionGroup = createSvgElement("g");
        selectionGroup.classList.add("sankey-node-selection");
        graphViewport.appendChild(selectionGroup);

        const nodeGroup = createSvgElement("g");
        nodeGroup.classList.add("sankey-nodes");
        graphViewport.appendChild(nodeGroup);

        const labelGroup = createSvgElement("g");
        labelGroup.classList.add("sankey-labels");
        graphViewport.appendChild(labelGroup);

        const linkPathGenerator = sankeyLinkHorizontal<VisualNode, VisualLink>();
        const linkElements: Array<{ link: GraphLink; path: SVGPathElement; label?: SVGTextElement }> = [];
        const nodeElements: Array<{ node: GraphNode; outline: SVGRectElement; rect: SVGRectElement; label?: SVGTextElement }> = [];

        const refreshGraph = (): void => {
            const hasSelection = this.selectedRowKeys.size > 0;
            linkElements.forEach(({ link, path, label }) => {
                const isHovered = this.hoveredLinkKey === link.key;
                const isSelected = this.isDataPointSelected(link.selectionIds);
                setAttributes(path, {
                    d: linkPathGenerator(link) || "",
                    stroke: isHovered ? this.getHoveredLinkColor(link.color) : link.color,
                    "stroke-opacity": hasSelection && !isSelected
                        ? 0.2
                        : this.host.colorPalette.isHighContrast || isSelected
                        ? 1
                        : isHovered
                            ? Math.min(0.92, Math.max(link.opacity, 0.72))
                            : link.opacity,
                    "stroke-width": link.width ?? 0,
                    "aria-pressed": String(isSelected),
                });

                if (label) {
                    setAttributes(label, this.getLinkLabelAttributes(link));
                }
            });

            nodeElements.forEach(({ node, outline, rect, label }) => {
                const x0 = node.x0 || 0;
                const x1 = node.x1 || 0;
                const y0 = node.y0 || 0;
                const y1 = node.y1 || 0;
                const isSelected = this.isDataPointSelected(node.selectionIds);
                const isFocused = this.focusedNodeId === node.id;

                setAttributes(outline, {
                    x: x0 - 3,
                    y: y0 - 3,
                    width: Math.max(1, x1 - x0) + 6,
                    height: Math.max(4, y1 - y0) + 6,
                    rx: 7,
                    ry: 7,
                    fill: "none",
                    stroke: this.host.colorPalette.isHighContrast
                        ? safeColour(this.host.colorPalette.foreground.value, "#000000")
                        : "#0f172a",
                    "stroke-width": (isSelected || isFocused) ? 2 : 0,
                    opacity: (isSelected || isFocused) ? 1 : 0,
                });

                setAttributes(rect, {
                    x: x0,
                    y: y0,
                    width: Math.max(1, x1 - x0),
                    height: Math.max(0, y1 - y0),
                    fill: node.color,
                    "fill-opacity": node.opacity,
                    stroke: this.host.colorPalette.isHighContrast
                        ? safeColour(this.host.colorPalette.foreground.value, "#000000")
                        : "rgba(15, 23, 42, 0.18)",
                    "stroke-width": 1,
                    "aria-pressed": String(isSelected),
                });

                if (label) {
                    setAttributes(label, this.getNodeLabelAttributes(node, viewport.width));
                }
            });
        };

        sankeyGraph.links.forEach((link: GraphLink) => {
            const path = createSvgElement("path");

            path.classList.add("sankey-link");

            setAttributes(path, {
                fill: "none",
                "stroke-linecap": "butt",
                tabindex: -1,
                focusable: "true",
                role: this.allowInteractions ? "button" : "img",
                "aria-label": this.getLinkAriaLabel(link),
                "data-focus-key": JSON.stringify(["link", link.key]),
            });

            const activateLink = (multiSelect: boolean): void => {
                this.selectLink(link, multiSelect);
            };

            path.addEventListener("click", (event: MouseEvent) => {
                if (!this.allowInteractions) {
                    return;
                }

                event.stopPropagation();
                activateLink(this.isMultiSelect(event));
            });

            path.addEventListener("contextmenu", (event: MouseEvent) => {
                event.preventDefault();
                event.stopPropagation();
                this.showContextMenu(link.contextMenuSelectionId, event);
            });

            path.addEventListener("mouseenter", (event: MouseEvent) => {
                this.hoveredLinkKey = link.key;
                this.showLinkTooltip(link, event.clientX, event.clientY);
                refreshGraph();
            });
            path.addEventListener("pointerup", (event: PointerEvent) => {
                if (event.pointerType === "touch") this.showTooltip(this.getLinkTooltipItems(link), link.selectionIds, event.clientX, event.clientY, true);
            });

            path.addEventListener("mousemove", (event: MouseEvent) => {
                this.moveTooltip(link.selectionIds, event.clientX, event.clientY);
            });

            path.addEventListener("mouseleave", () => {
                if (this.hoveredLinkKey === link.key) {
                    this.hoveredLinkKey = undefined;
                    this.hideTooltip();
                    refreshGraph();
                }
            });

            path.addEventListener("focus", () => {
                this.hoveredLinkKey = link.key;
                this.showLinkTooltipAtElement(link, path);
                refreshGraph();
            });

            path.addEventListener("blur", () => {
                if (this.hoveredLinkKey === link.key) {
                    this.hoveredLinkKey = undefined;
                    this.hideTooltip();
                    refreshGraph();
                }
            });

            path.addEventListener("keydown", (event: KeyboardEvent) => {
                if (this.allowInteractions && this.isActivationKey(event)) {
                    event.preventDefault();
                    event.stopPropagation();
                    activateLink(this.isMultiSelect(event));
                    return;
                }

                if (this.isContextMenuKey(event)) {
                    event.preventDefault();
                    event.stopPropagation();
                    this.showContextMenuAtElement(link.contextMenuSelectionId, path);
                }
            });

            linkGroup.appendChild(path);

            const linkLabelText = this.getLinkLabelText(link);
            let label: SVGTextElement | undefined;

            if (linkLabelText) {
                label = createSvgElement("text");
                label.classList.add("sankey-link-label");
                label.textContent = linkLabelText;
                linkLabelGroup.appendChild(label);
            }

            linkElements.push({ link, path, label });
        });

        sankeyGraph.nodes.forEach((node: GraphNode) => {
            const outline = createSvgElement("rect");
            outline.classList.add("sankey-node-outline");
            selectionGroup.appendChild(outline);

            const rect = createSvgElement("rect");
            rect.classList.add("sankey-node");

            setAttributes(rect, {
                rx: 4,
                ry: 4,
                tabindex: -1,
                focusable: "true",
                role: this.allowInteractions ? "button" : "img",
                "aria-label": this.getNodeAriaLabel(node),
                "data-focus-key": JSON.stringify(["node", node.id]),
            });

            const activateNode = (multiSelect: boolean): void => {
                if (selectedNodeName === node.id && !multiSelect
                    && this.selectedRowKeys.size === node.selectionIds.length
                    && node.selectionIds.every(id => this.selectedRowKeys.has(id.getKey()))) {
                    this.clearSelection();
                    return;
                }

                this.selectNode(node, multiSelect);
            };

            rect.addEventListener("pointerdown", (event: PointerEvent) => {
                this.startNodeDrag(
                    event,
                    rect,
                    node,
                    sankeyGraph,
                    sankeyLayout,
                    dragBounds,
                    refreshGraph,
                );
            });

            rect.addEventListener("click", (event: MouseEvent) => {
                if (!this.allowInteractions) {
                    return;
                }

                event.stopPropagation();
                if (this.suppressClickSelection) {
                    this.suppressClickSelection = false;
                    return;
                }

                activateNode(this.isMultiSelect(event));
            });

            rect.addEventListener("contextmenu", (event: MouseEvent) => {
                event.preventDefault();
                event.stopPropagation();
                this.showContextMenu(node.contextMenuSelectionId, event);
            });

            rect.addEventListener("mouseenter", (event: MouseEvent) => {
                this.showNodeTooltip(node, event.clientX, event.clientY);
            });
            rect.addEventListener("pointerup", (event: PointerEvent) => {
                if (event.pointerType === "touch" && !this.suppressClickSelection) this.showTooltip(this.getNodeTooltipItems(node), node.selectionIds, event.clientX, event.clientY, true);
            });

            rect.addEventListener("mousemove", (event: MouseEvent) => {
                this.moveTooltip(node.selectionIds, event.clientX, event.clientY);
            });

            rect.addEventListener("mouseleave", () => {
                this.hideTooltip();
            });

            rect.addEventListener("focus", () => {
                this.focusedNodeId = node.id;
                this.showNodeTooltipAtElement(node, rect);
                refreshGraph();
            });

            rect.addEventListener("blur", () => {
                if (this.focusedNodeId === node.id) {
                    this.focusedNodeId = undefined;
                    this.hideTooltip();
                    refreshGraph();
                }
            });

            rect.addEventListener("keydown", (event: KeyboardEvent) => {
                if (this.allowInteractions && this.isActivationKey(event)) {
                    event.preventDefault();
                    event.stopPropagation();
                    activateNode(this.isMultiSelect(event));
                    return;
                }

                if (this.isContextMenuKey(event)) {
                    event.preventDefault();
                    event.stopPropagation();
                    this.showContextMenuAtElement(node.contextMenuSelectionId, rect);
                }
            });

            nodeGroup.appendChild(rect);

            const nodeLabelText = this.getNodeLabelText(node);
            let label: SVGTextElement | undefined;

            if (nodeLabelText) {
                label = createSvgElement("text");

                label.classList.add("sankey-label");
                label.textContent = nodeLabelText;
                labelGroup.appendChild(label);
            }

            nodeElements.push({ node, outline, rect, label });
        });

        this.refreshSelection = refreshGraph;
        this.svg.querySelector("[data-focus-key]")?.setAttribute("tabindex", "0");
        refreshGraph();
    }

    private renderWarnings(warnings: string[]): void {
        warnings = [...new Set([...this.dataWarnings, ...warnings])];
        if (warnings.length === 0) {
            this.warning.textContent = "";
            this.warning.classList.remove("is-visible");
            return;
        }

        const isDetail = (warning: string): boolean => /^(Row |Additional invalid)/.test(warning);
        const displayedWarnings = [...warnings.filter(warning => !isDetail(warning)), ...warnings.filter(isDetail).slice(0, 2)];
        const suffix = warnings.length > displayedWarnings.length ? ` (+${warnings.length - displayedWarnings.length} more)` : "";
        this.warning.textContent = `${displayedWarnings.join(" ")}${suffix}`;
        this.warning.classList.add("is-visible");
    }

    private showLandingPage(): void {
        this.warning.textContent = "";
        this.warning.classList.remove("is-visible");
        this.landingPage.classList.add("is-visible");
    }

    private hideLandingPage(): void {
        this.landingPage.classList.remove("is-visible");
    }

    private renderMessage(message: string): void {
        this.warning.textContent = "";
        this.warning.classList.remove("is-visible");

        const messageGroup = createSvgElement("g");
        messageGroup.classList.add("sankey-empty");

        const background = createSvgElement("rect");
        setAttributes(background, {
            x: 16,
            y: 16,
            width: Math.max(120, this.svg.viewBox.baseVal.width - 32),
            height: Math.max(80, this.svg.viewBox.baseVal.height - 48),
            rx: 12,
            ry: 12,
            fill: this.host.colorPalette.isHighContrast
                ? safeColour(this.host.colorPalette.background.value, "#ffffff")
                : "rgba(248, 250, 252, 0.92)",
            stroke: this.host.colorPalette.isHighContrast
                ? safeColour(this.host.colorPalette.foreground.value, "#000000")
                : "rgba(148, 163, 184, 0.35)",
        });

        const text = createSvgElement("text");
        text.textContent = message;
        setAttributes(text, {
            x: this.svg.viewBox.baseVal.width / 2,
            y: this.svg.viewBox.baseVal.height / 2,
            "text-anchor": "middle",
            "dominant-baseline": "middle",
            "font-size": 13,
            fill: this.host.colorPalette.isHighContrast
                ? safeColour(this.host.colorPalette.foreground.value, "#000000")
                : "#334155",
        });

        messageGroup.appendChild(background);
        messageGroup.appendChild(text);
        this.svg.appendChild(messageGroup);
        this.renderWarnings([]);
    }

    private handleWheelZoom(event: WheelEvent): void {
        if (!this.allowInteractions || !this.currentGraphViewport || !this.currentViewport) {
            return;
        }

        if (!(event.ctrlKey || event.metaKey)) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        this.hideTooltip();

        const nextScale = clamp(
            this.zoomState.scale * Math.exp(-event.deltaY * wheelZoomSensitivity),
            minZoomScale,
            maxZoomScale,
        );
        this.zoomTo(nextScale, event.clientX, event.clientY);
    }

    private startViewportPan(event: PointerEvent): void {
        if (
            !this.allowInteractions
            || this.cancelGesture
            || event.button !== 0
            || !this.currentViewport
            || !this.currentGraphViewport
            || this.zoomState.scale <= minZoomScale
        ) {
            return;
        }

        event.preventDefault();
        this.hideTooltip();

        const startClientX = event.clientX;
        const startClientY = event.clientY;
        const startSvgPoint = this.getSvgPointFromClient(startClientX, startClientY);
        const startTranslateX = this.zoomState.translateX;
        const startTranslateY = this.zoomState.translateY;
        let moved = false;

        this.svg.classList.add("is-panning");
        this.svg.setPointerCapture(event.pointerId);

        const handlePointerMove = (moveEvent: PointerEvent): void => {
            if (moveEvent.pointerId !== event.pointerId) return;
            const deltaX = moveEvent.clientX - startClientX;
            const deltaY = moveEvent.clientY - startClientY;

            if (!moved && Math.max(Math.abs(deltaX), Math.abs(deltaY)) < dragStartThreshold) {
                return;
            }

            moved = true;
            const point = this.getSvgPointFromClient(moveEvent.clientX, moveEvent.clientY);
            this.zoomState.translateX = startTranslateX + point.x - startSvgPoint.x;
            this.zoomState.translateY = startTranslateY + point.y - startSvgPoint.y;
            this.normalizeZoomState(this.currentViewport!);
            this.applyGraphViewportTransform();
        };

        const finishPan = (): void => {
            this.cancelGesture = undefined;
            this.svg.removeEventListener("lostpointercapture", handlePointerCancel);
            this.svg.classList.remove("is-panning");

            if (this.svg.hasPointerCapture(event.pointerId)) {
                this.svg.releasePointerCapture(event.pointerId);
            }

            this.svg.removeEventListener("pointermove", handlePointerMove);
            this.svg.removeEventListener("pointerup", handlePointerUp);
            this.svg.removeEventListener("pointercancel", handlePointerCancel);

            if (moved) {
                this.suppressClickSelection = true;
            }
        };

        const handlePointerUp = (upEvent: PointerEvent): void => {
            if (upEvent.pointerId !== event.pointerId) return;
            finishPan();
        };

        const handlePointerCancel = (cancelEvent: PointerEvent): void => {
            if (cancelEvent.pointerId !== event.pointerId) return;
            finishPan();
        };

        this.cancelGesture = finishPan;
        this.svg.addEventListener("lostpointercapture", handlePointerCancel);
        this.svg.addEventListener("pointermove", handlePointerMove);
        this.svg.addEventListener("pointerup", handlePointerUp);
        this.svg.addEventListener("pointercancel", handlePointerCancel);
    }

    private getSvgPointFromClient(clientX: number, clientY: number): Point {
        const transform = this.svg.getScreenCTM();
        if (transform && (transform.a * transform.d - transform.b * transform.c) !== 0) {
            return new DOMPoint(clientX, clientY).matrixTransform(transform.inverse());
        }
        const svgBounds = this.svg.getBoundingClientRect();
        return {
            x: clientX - svgBounds.left,
            y: clientY - svgBounds.top,
        };
    }

    private getGraphPointFromClient(clientX: number, clientY: number): Point {
        const svgPoint = this.getSvgPointFromClient(clientX, clientY);
        return {
            x: (svgPoint.x - this.zoomState.translateX) / this.zoomState.scale,
            y: (svgPoint.y - this.zoomState.translateY) / this.zoomState.scale,
        };
    }

    private zoomTo(nextScale: number, clientX: number, clientY: number): void {
        if (!this.currentGraphViewport || !this.currentViewport) {
            return;
        }

        const normalizedScale = clamp(nextScale, minZoomScale, maxZoomScale);
        if (Math.abs(normalizedScale - this.zoomState.scale) < 0.001) {
            return;
        }

        const svgPoint = this.getSvgPointFromClient(clientX, clientY);
        const graphX = (svgPoint.x - this.zoomState.translateX) / this.zoomState.scale;
        const graphY = (svgPoint.y - this.zoomState.translateY) / this.zoomState.scale;

        this.zoomState.scale = normalizedScale;
        this.zoomState.translateX = svgPoint.x - (graphX * normalizedScale);
        this.zoomState.translateY = svgPoint.y - (graphY * normalizedScale);
        this.normalizeZoomState(this.currentViewport);
        this.applyGraphViewportTransform();
    }

    private normalizeZoomState(viewport: IViewport): void {
        this.zoomState.scale = clamp(this.zoomState.scale, minZoomScale, maxZoomScale);

        if (this.zoomState.scale <= minZoomScale + 0.001) {
            this.zoomState.scale = minZoomScale;
            this.zoomState.translateX = 0;
            this.zoomState.translateY = 0;
            return;
        }

        const minTranslateX = viewport.width - (viewport.width * this.zoomState.scale);
        const minTranslateY = viewport.height - (viewport.height * this.zoomState.scale);

        this.zoomState.translateX = clamp(this.zoomState.translateX, minTranslateX, 0);
        this.zoomState.translateY = clamp(this.zoomState.translateY, minTranslateY, 0);
    }

    private applyGraphViewportTransform(): void {
        if (this.currentGraphViewport) {
            setAttributes(this.currentGraphViewport, {
                transform: `matrix(${this.zoomState.scale} 0 0 ${this.zoomState.scale} ${this.zoomState.translateX} ${this.zoomState.translateY})`,
            });
        }

        const isPannable = this.allowInteractions && Boolean(this.currentGraphViewport) && this.zoomState.scale > minZoomScale + 0.001;
        this.svg.classList.toggle("is-pannable", isPannable);
        if (!isPannable) {
            this.svg.classList.remove("is-panning");
        }
    }

    private startNodeDrag(
        event: PointerEvent,
        rect: SVGRectElement,
        node: GraphNode,
        graph: SankeyGraph<VisualNode, VisualLink>,
        sankeyLayout: SankeyGenerator,
        dragBounds: DragBounds,
        refreshGraph: () => void,
    ): void {
        if (!this.allowInteractions || this.cancelGesture || event.button !== 0) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        this.hideTooltip();

        const startClientY = event.clientY;
        const startClientX = event.clientX;
        const startGraphPoint = this.getGraphPointFromClient(startClientX, startClientY);
        const pointerOffsetX = startGraphPoint.x - (node.x0 || dragBounds.left);
        const pointerOffsetY = startGraphPoint.y - (node.y0 || dragBounds.top);
        let moved = false;
        let animationFrameId: number | undefined;

        rect.classList.add("is-dragging");
        rect.setPointerCapture(event.pointerId);

        const renderDragFrame = (): void => {
            animationFrameId = undefined;
            sankeyLayout.update(graph);
            refreshGraph();
        };

        const scheduleDragFrame = (): void => {
            if (animationFrameId !== undefined) {
                return;
            }

            animationFrameId = window.requestAnimationFrame(renderDragFrame);
        };

        const handlePointerMove = (moveEvent: PointerEvent): void => {
            if (moveEvent.pointerId !== event.pointerId) return;
            const deltaX = moveEvent.clientX - startClientX;
            const deltaY = moveEvent.clientY - startClientY;

            if (!moved && Math.max(Math.abs(deltaX), Math.abs(deltaY)) < dragStartThreshold) {
                return;
            }

            moved = true;

            const nodeWidth = Math.max(1, (node.x1 || 0) - (node.x0 || 0));
            const nodeHeight = Math.max(0, (node.y1 ?? 0) - (node.y0 ?? 0));
            const pointerPoint = this.getGraphPointFromClient(moveEvent.clientX, moveEvent.clientY);
            const desiredX0 = clamp(pointerPoint.x - pointerOffsetX, dragBounds.left, dragBounds.right - nodeWidth);
            const desiredY0 = clamp(pointerPoint.y - pointerOffsetY, dragBounds.top, dragBounds.bottom - nodeHeight);

            node.x0 = desiredX0;
            node.x1 = desiredX0 + nodeWidth;
            node.y0 = desiredY0;
            node.y1 = desiredY0 + nodeHeight;
            scheduleDragFrame();
        };

        const finishDrag = (commit = true): void => {
            this.cancelGesture = undefined;
            rect.removeEventListener("lostpointercapture", handlePointerCancel);
            rect.classList.remove("is-dragging");

            if (rect.hasPointerCapture(event.pointerId)) {
                rect.releasePointerCapture(event.pointerId);
            }

            rect.removeEventListener("pointermove", handlePointerMove);
            rect.removeEventListener("pointerup", handlePointerUp);
            rect.removeEventListener("pointercancel", handlePointerCancel);

            if (animationFrameId !== undefined) {
                window.cancelAnimationFrame(animationFrameId);
                animationFrameId = undefined;
            }

            if (!moved || !commit) {
                return;
            }

            clampNodeToBounds(node, dragBounds);
            sankeyLayout.update(graph);
            refreshGraph();
            this.suppressClickSelection = true;
            this.persistNodePositions(graph, dragBounds, node.id);
        };

        const handlePointerUp = (upEvent: PointerEvent): void => {
            if (upEvent.pointerId !== event.pointerId) return;
            finishDrag();
        };

        const handlePointerCancel = (cancelEvent: PointerEvent): void => {
            if (cancelEvent.pointerId !== event.pointerId) return;
            finishDrag(false);
        };

        this.cancelGesture = () => finishDrag(false);
        rect.addEventListener("lostpointercapture", handlePointerCancel);
        rect.addEventListener("pointermove", handlePointerMove);
        rect.addEventListener("pointerup", handlePointerUp);
        rect.addEventListener("pointercancel", handlePointerCancel);
    }

    private applyPersistedNodePositions(
        graph: SankeyGraph<VisualNode, VisualLink>,
        nodePositionMap: NodePositionMap,
        dragBounds: DragBounds,
    ): void {
        const layoutWidth = Math.max(1, dragBounds.right - dragBounds.left);
        const layoutHeight = Math.max(1, dragBounds.bottom - dragBounds.top);

        graph.nodes.forEach((currentNode: GraphNode) => {
            const storedPosition = nodePositionMap[persistentNodeKey(currentNode.id)];
            if (!storedPosition) {
                return;
            }

            const nodeWidth = Math.max(1, (currentNode.x1 || 0) - (currentNode.x0 || 0));
            const nodeHeight = Math.max(0, (currentNode.y1 ?? 0) - (currentNode.y0 ?? 0));

            if (isFiniteNumber(storedPosition.x)) {
                const availableWidth = Math.max(1, layoutWidth - nodeWidth);
                const desiredX0 = dragBounds.left + clamp(storedPosition.x, 0, 1) * availableWidth;
                currentNode.x0 = desiredX0;
                currentNode.x1 = desiredX0 + nodeWidth;
            }

            if (isFiniteNumber(storedPosition.y)) {
                const availableHeight = Math.max(1, layoutHeight - nodeHeight);
                const desiredY0 = dragBounds.top + clamp(storedPosition.y, 0, 1) * availableHeight;
                currentNode.y0 = desiredY0;
                currentNode.y1 = desiredY0 + nodeHeight;
            }

            clampNodeToBounds(currentNode, dragBounds);
        });
    }

    private persistNodePositions(graph: SankeyGraph<VisualNode, VisualLink>, dragBounds: DragBounds, movedId: string): void {
        const existingPositionMap = this.parseNodePositionMap(this.formattingSettings.persistedState.nodePositionMap.value);
        const currentPositionMap = this.buildNodePositionMap(graph, dragBounds);
        const movedKey = persistentNodeKey(movedId);
        const nextPositionMap: NodePositionMap = {
            ...Object.fromEntries(Object.entries(existingPositionMap).filter(([id]) => Object.hasOwn(currentPositionMap, id))),
            [movedKey]: currentPositionMap[movedKey],
        };
        const currentSerialized = this.serializeNodePositionMap(existingPositionMap);
        const nextSerialized = this.serializeNodePositionMap(nextPositionMap);

        if (nextSerialized === currentSerialized) {
            return;
        }

        this.persistProperties({
            merge: [
                {
                    objectName: "persistedState",
                    selector: undefined,
                    properties: {
                        nodePositionMap: nextSerialized,
                    },
                },
            ],
        });
    }

    private buildNodePositionMap(graph: SankeyGraph<VisualNode, VisualLink>, dragBounds: DragBounds): NodePositionMap {
        const layoutWidth = Math.max(1, dragBounds.right - dragBounds.left);
        const layoutHeight = Math.max(1, dragBounds.bottom - dragBounds.top);
        const positionMap: NodePositionMap = Object.create(null);

        graph.nodes.forEach((node: GraphNode) => {
            const nodeWidth = Math.max(1, (node.x1 || 0) - (node.x0 || 0));
            const nodeHeight = Math.max(0, (node.y1 ?? 0) - (node.y0 ?? 0));
            const availableWidth = Math.max(1, layoutWidth - nodeWidth);
            const availableHeight = Math.max(1, layoutHeight - nodeHeight);

            positionMap[persistentNodeKey(node.id)] = {
                x: clamp(((node.x0 || dragBounds.left) - dragBounds.left) / availableWidth, 0, 1),
                y: clamp(((node.y0 || dragBounds.top) - dragBounds.top) / availableHeight, 0, 1),
            };
        });

        return positionMap;
    }

    private parseNodePositionMap(jsonValue: string | undefined): NodePositionMap {
        if (!jsonValue) {
            return {};
        }

        try {
            const parsed = readDictionary(jsonValue);
            const nodePositionMap: NodePositionMap = Object.create(null);

            Object.keys(parsed || {}).forEach((key: string) => {
                const value = parsed[key];

                if (typeof value === "number" && Number.isFinite(value)) {
                    nodePositionMap[persistentNodeKey(key)] = { y: clamp(value, 0, 1) };
                    return;
                }

                if (typeof value === "object" && value !== null) {
                    const position = value as Partial<NodePosition>;
                    const normalizedPosition: NodePosition = {};

                    if (isFiniteNumber(position.x)) {
                        normalizedPosition.x = clamp(position.x, 0, 1);
                    }

                    if (isFiniteNumber(position.y)) {
                        normalizedPosition.y = clamp(position.y, 0, 1);
                    }

                    if (normalizedPosition.x !== undefined || normalizedPosition.y !== undefined) {
                        nodePositionMap[persistentNodeKey(key)] = normalizedPosition;
                    }
                }
            });

            return nodePositionMap;
        } catch {
            return {};
        }
    }

    private serializeNodePositionMap(nodePositionMap: NodePositionMap): string {
        const sortedKeys = Object.keys(nodePositionMap).sort((left: string, right: string) => left.localeCompare(right)).slice(0, maxStateEntries);
        const normalized: NodePositionMap = Object.create(null);

        sortedKeys.forEach((key: string) => {
            const currentPosition = nodePositionMap[key];
            const nextPosition: NodePosition = {};

            if (isFiniteNumber(currentPosition?.x)) {
                nextPosition.x = Math.round(clamp(currentPosition.x, 0, 1) * nodePositionPrecision) / nodePositionPrecision;
            }

            if (isFiniteNumber(currentPosition?.y)) {
                nextPosition.y = Math.round(clamp(currentPosition.y, 0, 1) * nodePositionPrecision) / nodePositionPrecision;
            }

            normalized[key] = nextPosition;
        });

        return writeDictionary(normalized);
    }

    private toPersistedStyle(color: string, opacity: number): PersistedStyle {
        return { color, opacity: Math.round(Math.max(0, Math.min(1, opacity)) * 100) };
    }

    private getActiveNodeTargetName(
        visualData: SankeyVisualData,
        persistedSelectedNodeName: string,
    ): string | undefined {
        return visualData.nodes.some(node => node.id === persistedSelectedNodeName) ? persistedSelectedNodeName : undefined;
    }

    private getNodeFormatTarget(
        visualData: SankeyVisualData,
        selectedNodeName?: string,
    ): FormatTargetState {
        if (selectedNodeName) {
            const selectedNode = visualData.nodes.find((node: VisualNode) => node.id === selectedNodeName);
            if (selectedNode) {
                return {
                    key: selectedNode.id,
                    label: `Selected node: ${selectedNode.label}`,
                    style: this.toPersistedStyle(selectedNode.color, selectedNode.opacity),
                    showStyleControls: true,
                    showFillControl: true,
                };
            }
        }

        return {
            key: noNodeSelectionFormatKey,
            label: "Select a node to override",
            style: defaultNodeStyle,
            showStyleControls: false,
            showFillControl: false,
        };
    }

    private getNodeLabelText(node: GraphNode): string | undefined {
        if (!this.formattingSettings.labels.show.value) {
            return undefined;
        }

        const showText = this.formattingSettings.labels.showText.value;
        const showValue = this.formattingSettings.labels.showValue.value;

        if (!showText && !showValue) {
            return undefined;
        }

        if (showText && showValue) {
            return `${node.label} (${this.formatConfiguredValue(this.getNodeDisplayValue(node))})`;
        }

        if (showText) {
            return node.label;
        }

        return this.formatConfiguredValue(this.getNodeDisplayValue(node));
    }

    private getLinkLabelText(link: GraphLink): string | undefined {
        if (!this.formattingSettings.linkLabels.show.value) {
            return undefined;
        }

        const showText = this.formattingSettings.linkLabels.showText.value;
        const showValue = this.formattingSettings.linkLabels.showValue.value;
        const showAsPercentage = this.formattingSettings.valueFormatting.showAsPercentage.value;

        if (!showText && !showValue) {
            return undefined;
        }

        const sourceLabel = this.getEndpointLabel(link.source);
        const targetLabel = this.getEndpointLabel(link.target);
        const linkText = `${sourceLabel} -> ${targetLabel}`;
        const formattedValue = this.formatConfiguredValue(link.value, showAsPercentage);

        if (showText && showValue) {
            return `${linkText} (${formattedValue})`;
        }

        if (showText) {
            return linkText;
        }

        return formattedValue;
    }

    private formatConfiguredValue(
        value: number,
        showAsPercentage: boolean = this.formattingSettings.valueFormatting.showAsPercentage.value,
    ): string {
        return showAsPercentage
            ? this.percentageValueFormatter.format(value)
            : this.modelValueFormatter.format(value);
    }

    private getHoveredLinkColor(color: string): string {
        return this.host.colorPalette.isHighContrast ? color : mixWithWhite(color, 0.28);
    }

    private getNodeTooltipItems(node: GraphNode): TooltipItem[] {
        return [
            {
                header: node.label,
                displayName: "Value",
                value: this.formatConfiguredValue(this.getNodeDisplayValue(node)),
                color: node.color,
            },
            {
                displayName: "Incoming",
                value: this.formatConfiguredValue(node.incomingValue),
            },
            {
                displayName: "Outgoing",
                value: this.formatConfiguredValue(node.outgoingValue),
            },
        ];
    }

    private getLinkTooltipItems(link: GraphLink): TooltipItem[] {
        const sourceLabel = this.getEndpointLabel(link.source);
        const targetLabel = this.getEndpointLabel(link.target);
        return [
            {
                header: `${sourceLabel} -> ${targetLabel}`,
                displayName: "Value",
                value: this.formatConfiguredValue(link.value),
                color: this.getHoveredLinkColor(link.color),
            },
        ];
    }

    private showNodeTooltip(node: GraphNode, clientX: number, clientY: number): void {
        this.showTooltip(this.getNodeTooltipItems(node), node.selectionIds, clientX, clientY);
    }

    private showNodeTooltipAtElement(node: GraphNode, element: SVGGraphicsElement): void {
        const [x, y] = this.getElementCenterCoordinates(element);
        this.showNodeTooltip(node, x, y);
    }

    private showLinkTooltip(link: GraphLink, clientX: number, clientY: number): void {
        this.showTooltip(this.getLinkTooltipItems(link), link.selectionIds, clientX, clientY);
    }

    private showLinkTooltipAtElement(link: GraphLink, element: SVGGraphicsElement): void {
        const [x, y] = this.getElementCenterCoordinates(element);
        this.showLinkTooltip(link, x, y);
    }

    private callHost(action: () => unknown, message: string): void {
        try {
            const result = action();
            // Host methods declared void may still return a rejected promise.
            if (result && typeof (result as PromiseLike<unknown>).then === "function") {
                void Promise.resolve(result).catch(() => { if (!this.destroyed) this.renderWarnings([message]); });
            }
        } catch {
            if (!this.destroyed) this.renderWarnings([message]);
        }
    }

    private persistProperties(changes: powerbi.VisualObjectInstancesToPersist): void {
        if (!this.canPersistFormatting || this.destroyed) return;
        this.callHost(() => this.host.persistProperties(changes), "Power BI could not save formatting. Please try again.");
    }

    private showTooltip(dataItems: TooltipItem[], identities: ISelectionId[], clientX: number, clientY: number, isTouchEvent = false): void {
        this.callHost(() => {
            if (!this.host.tooltipService.enabled()) {
                return;
            }

            return this.host.tooltipService.show({
                coordinates: [clientX, clientY],
                isTouchEvent,
                dataItems,
                identities,
            });
        }, "The Power BI tooltip is unavailable. Please try again.");
    }

    private moveTooltip(identities: ISelectionId[], clientX: number, clientY: number): void {
        this.callHost(() => {
            if (!this.host.tooltipService.enabled()) {
                return;
            }

            return this.host.tooltipService.move({
                coordinates: [clientX, clientY],
                isTouchEvent: false,
                identities,
            });
        }, "The Power BI tooltip is unavailable. Please try again.");
    }

    private hideTooltip(): void {
        this.callHost(() => {
            if (!this.host.tooltipService.enabled()) {
                return;
            }

            return this.host.tooltipService.hide({
                isTouchEvent: false,
                immediately: false,
            });
        }, "The Power BI tooltip is unavailable. Please try again.");
    }

    private getNodeLabelAttributes(node: GraphNode, viewportWidth: number): Record<string, string | number> {
        const x0 = node.x0 || 0;
        const x1 = node.x1 || 0;
        const y0 = node.y0 || 0;
        const y1 = node.y1 || 0;
        const anchorOnLeft = x0 < viewportWidth / 2;
        const labelX = anchorOnLeft ? x1 + 8 : x0 - 8;
        const labelAnchor = anchorOnLeft ? "start" : "end";

        return {
            x: labelX,
            y: (y0 + y1) / 2,
            "text-anchor": labelAnchor,
            "dominant-baseline": "middle",
            "font-size": finiteSetting(this.formattingSettings.labels.fontSize.value, 12, 8, 28),
            fill: this.host.colorPalette.isHighContrast
                ? safeColour(this.host.colorPalette.foreground.value, "#000000")
                : this.formattingSettings.labels.fill.value.value,
        };
    }

    private getLinkLabelAttributes(link: GraphLink): Record<string, string | number> {
        const sourceNode = typeof link.source === "string" ? undefined : link.source;
        const targetNode = typeof link.target === "string" ? undefined : link.target;
        const sourceX = sourceNode?.x1 || 0;
        const targetX = targetNode?.x0 || sourceX;
        const centerX = sourceX + ((targetX - sourceX) / 2);
        const centerY = ((link.y0 || 0) + (link.y1 || 0)) / 2;

        return {
            x: centerX,
            y: centerY,
            "text-anchor": "middle",
            "dominant-baseline": "middle",
            "font-size": finiteSetting(this.formattingSettings.linkLabels.fontSize.value, 10, 8, 28),
            fill: this.host.colorPalette.isHighContrast
                ? safeColour(this.host.colorPalette.foreground.value, "#000000")
                : this.formattingSettings.linkLabels.fill.value.value,
        };
    }

    private getNodeDisplayValue(node: GraphNode): number {
        if (isFiniteNumber(node.value)) {
            return node.value;
        }

        return Math.max(node.incomingValue, node.outgoingValue);
    }

    private getEndpointLabel(nodeReference: string | VisualNode): string {
        if (typeof nodeReference === "string") {
            return nodeReference.replace(layerSuffixPattern, "");
        }

        return nodeReference.label;
    }

    private getNodeAriaLabel(node: GraphNode): string {
        return `Node ${node.label}, value ${this.formatConfiguredValue(this.getNodeDisplayValue(node))}`;
    }

    private getLinkAriaLabel(link: GraphLink): string {
        return `Flow ${this.getEndpointLabel(link.source)} to ${this.getEndpointLabel(link.target)}, value ${this.formatConfiguredValue(link.value)}`;
    }

    private getElementCenterCoordinates(element: SVGGraphicsElement): [number, number] {
        const bounds = element.getBoundingClientRect();
        return [
            bounds.left + (bounds.width / 2),
            bounds.top + (bounds.height / 2),
        ];
    }

    private isActivationKey(event: KeyboardEvent): boolean {
        return event.key === "Enter" || event.key === " ";
    }

    private isContextMenuKey(event: KeyboardEvent): boolean {
        return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
    }

    private isMultiSelect(event: MouseEvent | KeyboardEvent): boolean {
        return event.ctrlKey || event.metaKey;
    }

    private showContextMenu(selectionId: ISelectionId | undefined, event: MouseEvent): void {
        this.showContextMenuAtCoordinates(selectionId, event.clientX, event.clientY);
    }

    private showContextMenuAtElement(selectionId: ISelectionId | undefined, element: SVGGraphicsElement): void {
        const [x, y] = this.getElementCenterCoordinates(element);
        this.showContextMenuAtCoordinates(selectionId, x, y);
    }

    private showContextMenuAtCoordinates(selectionId: ISelectionId | undefined, x: number, y: number): void {
        void Promise.resolve().then(() => this.selectionManager.showContextMenu(
            selectionId || ({} as ISelectionId),
            {
                x,
                y,
            },
        )).catch(() => this.renderWarnings(["The Power BI context menu is unavailable. Please try again."]));
    }

    private selectVisualDataPoint(selectionIds: ISelectionId[], multiSelect: boolean): void {
        if (selectionIds.length === 0) {
            return;
        }

        void Promise.resolve().then(() => this.selectionManager.select(selectionIds, multiSelect)).then(() => this.syncSelection())
            .catch(() => this.renderWarnings(["Power BI could not apply the selection. Please try again."]));
    }

    private syncSelection(): void {
        if (this.destroyed) return;
        const selectionIds = this.selectionManager.getSelectionIds() as ISelectionId[];
        this.selectedRowKeys = new Set(selectionIds.map(id => id.getKey()));
        this.refreshSelection?.();
    }

    private isDataPointSelected(selectionIds: ISelectionId[]): boolean {
        if (!this.selectedRowKeys.size) return false;
        const cached = this.selectionCache.get(selectionIds);
        if (cached?.keys === this.selectedRowKeys) return cached.selected;
        const selected = selectionIds.some(id => this.selectedRowKeys.has(id.getKey()));
        this.selectionCache.set(selectionIds, { keys: this.selectedRowKeys, selected });
        return selected;
    }

    private persistSelectedNodeName(nodeId?: string): void {
        this.pendingSelectedNodeName = nodeId;
        this.callHost(() => this.host.refreshHostData(), "Power BI could not refresh formatting. Please try again.");
    }

    private selectNode(node: VisualNode, multiSelect: boolean): void {
        if (!this.allowInteractions) {
            return;
        }

        this.persistSelectedNodeName(node.id);
        this.selectVisualDataPoint(node.selectionIds, multiSelect);
    }

    private selectLink(link: VisualLink, multiSelect: boolean): void {
        if (!this.allowInteractions) {
            return;
        }

        this.persistSelectedNodeName(undefined);
        this.selectVisualDataPoint(link.selectionIds, multiSelect);
    }

    private clearSelection(): void {
        if (!this.allowInteractions) {
            return;
        }

        this.persistSelectedNodeName(undefined);
        void Promise.resolve().then(() => this.selectionManager.clear()).then(() => this.syncSelection())
            .catch(() => this.renderWarnings(["Power BI could not clear the selection. Please try again."]));
    }

    private addPersistedStateResetDescriptors(formattingModel: powerbi.visuals.FormattingModel): void {
        const defaultNodesCard = formattingModel.cards.find(
            (card: powerbi.visuals.FormattingCard | powerbi.visuals.FormattingCardPlaceholder): card is powerbi.visuals.FormattingCard =>
                "groups" in card && card.displayName === this.formattingSettings.defaultNodes.displayName,
        );

        if (!defaultNodesCard) {
            return;
        }

        defaultNodesCard.revertToDefaultDescriptors = [
            ...(defaultNodesCard.revertToDefaultDescriptors || []),
            ...this.getPersistedStateResetDescriptors(),
            ...this.nodeColours.resetDescriptors(),
        ];
    }

    private getPersistedStateResetDescriptors(): powerbi.visuals.FormattingDescriptor[] {
        return [
            "selectedNodeName",
            "selectedLinkName",
            "paletteState",
            "nodeStyleMap",
            "linkStyleMap",
            "nodePositionMap",
            "nodeGlobalStyle",
            "nodeFormatSyncState",
            "linkFormatSyncState",
        ].map((propertyName: string) => ({
            objectName: "persistedState",
            propertyName,
        }));
    }
}
