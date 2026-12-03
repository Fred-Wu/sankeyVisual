const styles = {
    defaultNodeColor: '#123456', defaultNodeOpacity: 90, useThemePalette: true,
    defaultLinkColor: '#654321', defaultLinkOpacity: 45, inheritLinkColor: true,
    nodeStyles: {}, linkStyles: {}, isHighContrast: false,
    highContrastForeground: '#ffffff', highContrastBackground: '#000000',
};

function createHost(options = {}) {
    const records = { selections: [], persisted: [], tooltips: [], menus: [], events: [] };
    let selectedIds = [];
    let selectionCallback;
    const selectionManager = {
        select: async (ids, multi) => {
            records.selections.push({ keys: ids.map(id => id.getKey()), multi });
            const requested = new Set(ids.map(id => id.getKey()));
            const current = new Map(selectedIds.map(id => [id.getKey(), id]));
            const allSelected = ids.every(id => current.has(id.getKey()));
            if (multi) {
                for (const id of ids) {
                    if (allSelected) current.delete(id.getKey());
                    else current.set(id.getKey(), id);
                }
                selectedIds = [...current.values()];
            } else {
                selectedIds = allSelected && current.size === requested.size ? [] : [...ids];
            }
            return [...selectedIds];
        },
        clear: async () => { records.selections.push({ clear: true }); selectedIds = []; },
        getSelectionIds: () => [...selectedIds],
        hasSelection: () => selectedIds.length > 0,
        registerOnSelectCallback: callback => { selectionCallback = callback; },
        showContextMenu: async (id, position) => records.menus.push({ key: id.getKey?.(), position }),
    };
    const host = {
        refreshHostData: () => {},
        locale: options.locale || 'en-AU',
        hostCapabilities: { allowInteractions: options.allowInteractions !== false },
        colorPalette: {
            isHighContrast: Boolean(options.highContrast),
            foreground: { value: '#ffffff' }, background: { value: '#000000' },
            getColor: () => ({ value: '#4e79a7' }),
        },
        eventService: Object.fromEntries(['renderingStarted', 'renderingFinished', 'renderingFailed']
            .map(name => [name, (_options, error) => records.events.push({ name, error })])),
        createSelectionIdBuilder() {
            const keys = [];
            const builder = {
                withCategory(column, index) { keys.push([column.source.displayName, column.values[index]]); return builder; },
                withTable(_table, index) { keys.push(['row', index]); return builder; },
                createSelectionId() { return { getKey: () => JSON.stringify(keys) }; },
            };
            return builder;
        },
        createSelectionManager: () => selectionManager,
        tooltipService: {
            enabled: () => options.tooltips !== false,
            show: value => records.tooltips.push({ type: 'show', ...value }),
            move: value => records.tooltips.push({ type: 'move', ...value }),
            hide: value => records.tooltips.push({ type: 'hide', ...value }),
        },
        persistProperties: value => records.persisted.push(value),
    };
    return { host, records, restoreSelection(ids) {
        selectedIds = ids;
        selectionCallback?.([...ids]);
    } };
}

function dataView(rows, options = {}) {
    const stageCount = options.stages ?? (rows[0]?.length - 1 || 3);
    const categories = Array.from({ length: stageCount }, (_, i) => ({
        displayName: `Stage ${i + 1}`, queryName: `stage${i}`, roles: { pairs: true }, type: { text: true },
    }));
    const measure = { displayName: 'Amount', queryName: 'amount', roles: { values: true }, type: { numeric: true }, format: options.format };
    const view = { metadata: { columns: [...categories, measure], objects: options.objects || {} } };
    if (options.mode === 'table') {
        view.table = { columns: view.metadata.columns, rows };
    } else {
        view.categorical = {
            categories: categories.map((source, i) => ({ source, values: rows.map(row => row[i]) })),
            values: [{ source: measure, values: rows.map(row => row[stageCount]) }],
        };
    }
    return view;
}

module.exports = { styles, createHost, dataView };

// Apply the public host persistence contract, including selector-scoped instances.
function applyProperties(objects, changes) {
    for (const item of changes.merge || []) {
        const object = objects[item.objectName] ||= {};
        const target = item.selector?.id === undefined ? object
            : (object.$instances ||= {})[item.selector.id] ||= {};
        Object.assign(target, item.properties);
    }
    for (const item of changes.remove || []) {
        const object = objects[item.objectName];
        if (!object) continue;
        if (item.selector?.id !== undefined) delete object.$instances?.[item.selector.id];
        else for (const key of Object.keys(item.properties)) delete object[key];
    }
}

module.exports.applyProperties = applyProperties;
