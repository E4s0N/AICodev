import { makeSecretProviderDefinitionRegistry } from "@aicodev/secret-provider-core/shared/definition";
import * as OnePassword from "@aicodev/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
