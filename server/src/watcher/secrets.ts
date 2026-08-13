import type { SecretProvider } from "./types.js";

export class EnvSecretProvider implements SecretProvider {
  readonly scheme = "env";
  async resolve(reference: string): Promise<string> {
    const key = reference.startsWith("env:") ? reference.slice(4) : reference;
    const value = process.env[key];
    if (!value) throw new Error(`Environment secret ${key} is not available`);
    return value;
  }
}

export class SecretProviderRegistry {
  private readonly providers = new Map<string, SecretProvider>();
  register(provider: SecretProvider): this { this.providers.set(provider.scheme, provider); return this; }
  async resolve(reference: string): Promise<string> {
    const separator = reference.indexOf(":");
    if (separator <= 0) throw new Error(`Secret reference must use provider syntax, for example env:NAME`);
    const scheme = reference.slice(0, separator);
    const provider = this.providers.get(scheme);
    if (!provider) throw new Error(`No secret provider registered for scheme ${scheme}`);
    return provider.resolve(reference);
  }
}
