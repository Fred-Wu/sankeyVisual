const { Visual } = require('../../src/visual');
const data = require('../../src/data');
const palettes = require('../../src/palettes');
const { VisualFormattingSettingsModel } = require('../../src/settings');
const { alignByInputOrder } = require('../../src/layout');
const { csvParse } = require('d3-dsv');

const { styles, createHost, dataView } = require('./host.cjs');

function build(rows, options = {}) {
    const { host } = createHost(options);
    return data.buildSankeyData(dataView(rows, options), host.colorPalette,
        { ...styles, ...options.styles }, options.identities === false ? undefined : host.createSelectionIdBuilder, host.locale);
}

function mount(options = {}) {
    document.getElementById('visual')?.remove();
    const element = document.createElement('div');
    element.id = 'visual';
    document.body.appendChild(element);
    const { host, records } = createHost(options);
    const visual = new Visual({ element, host });
    let view = options.noFields ? undefined : dataView(options.rows || [
        ['East', 'Online', 'A', 80], ['East', 'Online', 'B', 40], ['West', 'Retail', 'B', 20],
    ], options);
    let viewport = options.viewport || { width: 900, height: 600 };
    let applied = 0;
    const app = {
        visual, host, records,
        render(update = {}) {
            if (update.rows) view = dataView(update.rows, { ...options, ...update });
            if (update.noFields) view = undefined;
            if (update.objects && view) view.metadata.objects = update.objects;
            viewport = update.viewport || viewport;
            visual.update({ dataViews: view ? [view] : [], viewport, type: 2 });
        },
        // Simulate Power BI applying persisted properties on a later update, not synchronously.
        flush() {
            for (let cycle = 0; cycle < 8; cycle++) {
                const pending = records.persisted.slice(applied);
                if (!pending.length) return;
                applied = records.persisted.length;
                for (const request of pending) for (const item of request.merge || []) {
                    if (view) Object.assign(view.metadata.objects[item.objectName] ||= {}, item.properties);
                }
                app.render();
            }
            throw new Error('Persisted formatting did not settle');
        },
        get objects() { return view?.metadata.objects; },
    };
    window.app = app;
    app.render();
    return app;
}

window.sankeyTest = { ...data, ...palettes, VisualFormattingSettingsModel, alignByInputOrder, csvParse, dataView, createHost, styles, build, mount };
