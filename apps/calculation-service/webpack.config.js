const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');
const { join } = require('path');

module.exports = {
  // Kullanılmayan taşıyıcıları bundle'a katmadan SDK'yı Node üzerinden yükle.
  // Terminus opsiyonel ORM sürücülerini çalışma anında çözer.
  externals: [
    { '@nestjs/terminus': 'commonjs @nestjs/terminus' },
    // RmqRecordBuilder ve serializer aynı RmqRecord sınıfını kullanmalı.
    { '@nestjs/microservices': 'commonjs @nestjs/microservices' },
    {
      '@nestjs/microservices/serializers/rmq-record.serializer.js':
        'commonjs @nestjs/microservices/serializers/rmq-record.serializer.js',
    },
  ],
  output: {
    path: join(__dirname, 'dist'),
    clean: true,
    ...(process.env.NODE_ENV !== 'production' && {
      devtoolModuleFilenameTemplate: '[absolute-resource-path]',
    }),
  },
  plugins: [
    new NxAppWebpackPlugin({
      // Nx'in mevcut dış bağımlılık ayarlarını koru.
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
