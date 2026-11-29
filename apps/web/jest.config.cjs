/** @type {import('jest').Config} */
module.exports = {
  rootDir: 'src',
  moduleFileExtensions: ['js', 'json', 'ts', 'tsx'],
  testRegex: '.*\\.spec\\.tsx?$',
  transform: {
    '^.+\\.(t|j)sx?$': [
      '<rootDir>/../../api/node_modules/ts-jest',
      {
        tsconfig: {
          module: 'CommonJS',
          jsx: 'react-jsx',
          esModuleInterop: true,
          strict: true,
        },
      },
    ],
  },
  modulePaths: ['<rootDir>/../../api/node_modules'],
  moduleNameMapper: {
    '\\.(png|jpe?g|svg|gif|webp)$': '<rootDir>/__mocks__/fileMock.cjs',
  },
  testEnvironment: 'node',
};
