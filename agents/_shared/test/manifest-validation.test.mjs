import assert from "assert";
import { validateManifest } from "../validateManifest.mjs";

// Valid manifest should pass without throwing.
const validManifest = {
  name: "sample-agent",
  version: "1.0.0",
  description: "A test agent",
};
assert.doesNotThrow(() => validateManifest(validManifest), "Valid manifest threw an error");

// Missing 'name' property should throw with the correct message.
const missingName = {
  version: "1.0.0",
};
assert.throws(
  () => validateManifest(missingName),
  /missing required property 'name'/,
  "Did not throw for manifest missing 'name'"
);

// Missing 'version' property should also throw.
const missingVersion = {
  name: "sample-agent",
};
assert.throws(
  () => validateManifest(missingVersion),
  /missing required property 'version'/,
  "Did not throw for manifest missing 'version'"
);

export default {};
