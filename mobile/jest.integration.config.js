const coverage = require("./jest.coverage");

/** @type {import('jest').Config} */
module.exports = {
  preset: "jest-expo",
  setupFilesAfterEnv: ["<rootDir>/testing/jest-setup.ts"],
  ...coverage("integration"),
  testMatch: ["**/*.integration.(test|spec).(ts|tsx|js|jsx)"],
  // Screen-integration suites are CPU-heavy under RNTL userEvent.
  testTimeout: 15000,
  maxWorkers: 2,
  moduleNameMapper: {
    "\\.svg": "<rootDir>/__mocks__/svgMock.js",
    "^phosphor-react-native(/.*)?$": "<rootDir>/__mocks__/phosphor-react-native.js",
  },
};
