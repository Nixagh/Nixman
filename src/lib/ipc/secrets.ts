import { commands } from "./bindings";

export function revealSecret(reference: string): Promise<string> {
  return commands.secretReveal(reference);
}

export function resolveSecretReferences(
  references: string[],
): Promise<Array<{ ref: string; value: string }>> {
  return commands.secretResolve(references);
}

export function testKeychain(): Promise<boolean> {
  return commands.keychainTest();
}
