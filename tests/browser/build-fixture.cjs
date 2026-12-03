const path = require('node:path');
const webpack = require('webpack');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');

module.exports = async () => {
    await new Promise((resolve, reject) => {
        const compiler = webpack({
            mode: 'development', devtool: 'inline-source-map',
            entry: { 'sankey-test': path.resolve(__dirname, 'entry.cjs'), 'host-test': path.resolve(__dirname, 'host-entry.cjs') },
            output: { path: path.resolve(__dirname, '../../.tmp/browser-tests'), filename: '[name].js' },
            resolve: { extensions: ['.ts', '.js', '.cjs'] },
            module: { rules: [
                { test: /\.ts$/, exclude: /node_modules/, use: { loader: 'ts-loader', options: { compilerOptions: { declaration: false } } } },
                { test: /\.less$/, use: [MiniCssExtractPlugin.loader, 'css-loader', 'less-loader'] },
            ] },
            plugins: [new MiniCssExtractPlugin({ filename: '[name].css' })],
        });
        compiler.run((error, stats) => compiler.close(() => {
            if (error) reject(error);
            else if (stats.hasErrors()) reject(new Error(stats.toString({ all: false, errors: true })));
            else resolve();
        }));
    });
};
