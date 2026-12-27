// Single source of truth: re-export the full schema validator.
// (Previously this file held a weak name/version-only check that let
// schema violations through; there is now exactly one validator.)
export { validateManifest, loadManifest } from './validate-manifest.mjs';
