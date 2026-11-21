import { commands } from "./bindings";
import type {
  NetworkOptions_Deserialize,
  ScriptRunInput_Deserialize,
  ScriptRunOutput_Serialize,
} from "./bindings";

export function runScriptPhase(
  input: ScriptRunInput_Deserialize,
  network: NetworkOptions_Deserialize,
): Promise<ScriptRunOutput_Serialize> {
  return commands.runScripts(input, network);
}
