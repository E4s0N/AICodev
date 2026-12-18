import { createWindowPreviewEnvironmentAtoms } from "@t3tools/client-runtime/state/windowPreview";

import { connectionAtomRuntime } from "../connection/runtime";

export const windowPreviewEnvironment = createWindowPreviewEnvironmentAtoms(connectionAtomRuntime);
