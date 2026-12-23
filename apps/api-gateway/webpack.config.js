const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');
const { IgnorePlugin } = require('webpack');
const { join } = require('path');

module.exports = {
  // Terminus opsiyonel ORM sürücülerini çalışma anında çözer.
  externals: [{ '@nestjs/terminus': 'commonjs @nestjs/terminus' }],
  target: 'node',
  output: {
    path: join(__dirname, 'dist'),
    clean: true,
  },
  plugins: [
    new IgnorePlugin({
      resourceRegExp:
        /^(mqtt|nats|@grpc\/grpc-js|@grpc\/proto-loader|@nestjs\/websockets\/socket-module|class-transformer\/storage)$/,
    }),
    new NxAppWebpackPlugin({
      mergeExternals: true,
      target: 'node',
      compiler: 'tsc',
      main: './src/main.ts',
      tsConfig: './tsconfig.app.json',
      assets: ['./src/assets'],
      optimization: false,
      outputHashing: 'none',
      generatePackageJson: false,
      sourceMap: true,
    }),
  ],
};
