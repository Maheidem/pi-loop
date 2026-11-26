/**
 * loop — loaded-version provenance.
 *
 * A running Pi session keeps whatever extension code it loaded at startup;
 * newer npm-store installs only apply after /reload. The /loop status
 * output therefore carries the version actually executing, so a stale copy
 * in this process is self-evident instead of mysterious.
 *
 * Thin wrapper over `extensionVersion` of `@maheidem/pi-panel-kit`. The
 * package.json path is resolved from THIS module's URL (one folder up).
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { extensionVersion } from "@maheidem/pi-panel-kit";

export function loopVersion(): string {
	return extensionVersion({
		packageJsonPath: path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"),
		suffix: " (loaded at session start; /reload picks up newer installs)",
	});
}
