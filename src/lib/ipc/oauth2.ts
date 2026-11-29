import { commands } from "./bindings";
import type { OAuth2Draft } from "@/lib/auth";

export type OAuth2Status = {
  authorized: boolean;
  expiresAt: number | null;
  scopes: string[];
  reauthorizationRequired: boolean;
};

export type OAuth2Result = {
  config: OAuth2Draft;
  status: OAuth2Status;
};

export async function authorizeOAuth2(config: OAuth2Draft): Promise<OAuth2Result> {
  return commands.oauth2Authorize(config);
}

export async function refreshOAuth2(config: OAuth2Draft): Promise<OAuth2Result> {
  return commands.oauth2Refresh(config);
}

export async function logoutOAuth2(config: OAuth2Draft): Promise<OAuth2Result> {
  return commands.oauth2Logout(config);
}

export async function oauth2Status(config: OAuth2Draft): Promise<OAuth2Status> {
  return commands.oauth2Status(config);
}
