const { Visual } = require('../../src/visual');
const data = require('../../src/data');
const palettes = require('../../src/palettes');
const { VisualFormattingSettingsModel } = require('../../src/settings');
const { alignByInputOrder } = require('../../src/layout');
const { csvParse } = require('d3-dsv');

const { styles, createHost, dataView, applyProperties } = require('./host.cjs');

function build(rows, options = {}) {
    const { host } = createHost(options);
    return data.buildSankeyData(dataView(rows, options), host.colorPalette,
        { ...styles, ...options.styles }, options.identities === false ? undefined : host.createSelectionIdBuilder, host.locale);
}

function mount(options = {}) {
    window.app?.visual.destroy();
    document.getElementById('visual')?.remove();
    const element = document.createElement('div');
    element.id = 'visual';
    document.body.appendChild(element);
    const { host, records, restoreSelection } = createHost(options);
    const visual = new Visual({ element, host });
    let view = options.noFields ? undefined : dataView(options.rows || [
        ['East', 'Online', 'A', 80], ['East', 'Online', 'B', 40], ['West', 'Retail', 'B', 20],
    ], options);
    let viewport = options.viewport || { width: 900, height: 600 };
    // Power BI ViewMode: View = 0, Edit = 1, InFocusEdit = 2.
    let viewMode = Object.hasOwn(options, 'viewMode') ? options.viewMode : 1;
    let applied = 0;
    const app = {
        visual, host, records, restoreSelection,
        render(update = {}) {
            if (update.rows) view = dataView(update.rows, { ...options, ...update });
            if (update.noFields) view = undefined;
            if (update.objects && view) view.metadata.objects = update.objects;
            viewport = update.viewport || viewport;
            if (Object.hasOwn(update, 'viewMode')) viewMode = update.viewMode;
            visual.update({ dataViews: view ? [view] : [], viewport, type: update.type ?? 2, viewMode,
                editMode: update.editMode ?? options.editMode });
        },
        // Simulate Power BI applying persisted properties on a later update, not synchronously.
        flush() {
            for (let cycle = 0; cycle < 8; cycle++) {
                const pending = records.persisted.slice(applied);
                if (!pending.length) return;
                applied = records.persisted.length;
                for (const request of pending) if (view) applyProperties(view.metadata.objects, request);
                app.render();
            }
            throw new Error('Persisted formatting did not settle');
        },
        get objects() { return view?.metadata.objects; },
        editColour(color, descriptor) {
            descriptor ||= visual.getFormattingModel().cards.find(card => card.displayName === 'Node Format')
                .groups.flatMap(group => group.slices).find(slice => slice.control.type === 'ColorPicker')
                .control.properties.descriptor;
            applyProperties(view.metadata.objects, { merge: [{ objectName: descriptor.objectName,
                selector: descriptor.selector, properties: { [descriptor.propertyName]: { solid: { color } } } }] });
            app.render();
        },
    };
    host.refreshHostData = () => app.render();
    window.app = app;
    app.render();
    return app;
}

window.sankeyTest = { Visual, ...require("../../src/validation"), ...require("../../src/persistence"), ...data, ...palettes, VisualFormattingSettingsModel, alignByInputOrder, csvParse, dataView, createHost, styles, build, mount };
