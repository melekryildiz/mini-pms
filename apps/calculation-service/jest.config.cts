/* eslint-disable */
const { readFileSync } = require('fs');

// Reading the SWC compilation config for the spec files
const swcJestConfig = JSON.parse(
  readFileSync(`${__dirname}/.spec.swcrc`, 'utf-8'),
);

// Disable .swcrc look-up by SWC core because we're passing in swcJestConfig ourselves
swcJestConfig.swcrc = false;

module.exports = {
  displayName: 'calculation-service',
  preset: '../../jest.preset.cjs',
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['@swc/jest', swcJestConfig],
  },
  moduleFileExtensions: ['ts', 'js', 'html'],
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transformIgnorePatterns: [
    'node_modules/.pnpm/(?!(?:@nestjs\\+typeorm|typeorm)@)',
    'node_modules/(?!\\.pnpm/|@nestjs/typeorm/|typeorm/)',
  ],
  collectCoverageFrom: ['src/app/**/*.service.ts'],
  coverageThreshold: { global: { lines: 80 } },
  coverageReporters: ['text', 'html', 'json-summary', 'lcovonly'],
  coverageDirectory: 'test-output/jest/coverage',
};
