const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const packagesRoot = path.resolve(workspaceRoot, 'packages');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [packagesRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
];
config.resolver.extraNodeModules = {
  '@lifesaver/shared-types': path.resolve(packagesRoot, 'shared-types/src/index.ts'),
  '@lifesaver/shared-config': path.resolve(packagesRoot, 'shared-config/src/index.ts'),
  '@lifesaver/shared-validation': path.resolve(packagesRoot, 'shared-validation/src/index.ts'),
  '@lifesaver/shared-api': path.resolve(packagesRoot, 'shared-api/src/index.ts'),
};

module.exports = config;
