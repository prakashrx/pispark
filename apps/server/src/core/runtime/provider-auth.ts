import type { SignInWhere } from "../../contract/provider-protocol.js";
import type { ProviderSettings } from "./provider-settings.js";
import { ProviderError } from "./provider-errors.js";
import { SignIns } from "../sign-in/sign-in.js";
export { safeAuthUrl } from "../sign-in/sign-in.js";

/** The service a server's connecting runs as: one at a time. */
const SERVER = "server";

/**
 * A model provider's sign-in: Pi's own login for it, run through the shared sign-in runner. Only
 * what is the provider's lives here: which methods it has, its lock, and Pi's login call.
 */
export class ProviderAuth {
  readonly flows: SignIns;
  constructor(
    private readonly settings: ProviderSettings,
    limits?: ConstructorParameters<typeof SignIns>[0],
  ) {
    this.flows = new SignIns(limits);
  }
  /** Starts signing in; a sign-in to the same provider that is still running ends first. */
  async start(provider: string, method: "api_key" | "oauth", where: SignInWhere = "here") {
    this.settings.require(provider);
    const auth = this.settings.runtime.getProvider(provider)!.auth;
    if ((method !== "api_key" && method !== "oauth") || !(method === "api_key" ? auth.apiKey?.login : auth.oauth?.login))
      throw new ProviderError("auth-invalid");
    await this.flows.cancelService(provider);
    const release = this.settings.claim(provider);
    return this.flows.start({
      service: provider,
      method,
      where,
      run: (interaction) =>
        this.settings.runtime
          .login(provider, method, interaction, { agentName: "PiSpark", getDeviceId: () => this.settings.deviceId })
          .then(() => undefined),
      settled: release,
    });
  }
  /** Connects one of the person's own model servers, through the same steps a sign-in takes. */
  async startServer(where: SignInWhere = "here") {
    await this.flows.cancelService(SERVER);
    return this.flows.start({
      service: SERVER,
      method: "api_key",
      where,
      run: async (interaction) => {
        await this.settings.connectServer(interaction);
      },
    });
  }
  observe(id: string, token: string) {
    return this.flows.observe(id, token);
  }
  respond(id: string, token: string, prompt: string, value: string) {
    this.flows.respond(id, token, prompt, value);
  }
  cancel(id: string, token: string) {
    this.flows.cancel(id, token);
  }
  shutdown() {
    return this.flows.shutdown();
  }
}
