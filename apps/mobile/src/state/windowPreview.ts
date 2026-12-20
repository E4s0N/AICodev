import { createWindowPreviewEnvironmentAtoms } from "@aicodev/client-runtime/state/windowPreview";

import { connectionAtomRuntime } from "../connection/runtime";

export const windowPreviewEnvironment = createWindowPreviewEnvironmentAtoms(connectionAtomRuntime);
