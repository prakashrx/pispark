import type { IncomingMessage, ServerResponse } from "node:http";
import { Type } from "typebox";
import {
  FIELD_NAME,
  MAX_FIELDS,
  MAX_SERVICE,
  MAX_VALUE_BYTES,
  SECRET_NAME,
  type SecretWrite,
  type SecretsList,
} from "../contract/secrets.js";
import type { Secrets } from "../core/secrets/secrets.js";
import { silentLogger, type SafeLogger } from "../core/logger.js";
import { body, failure, logFailure, sendJson, statusOf } from "./io.js";
import { exact, shaped, type Same } from "./shape.js";
import type { Static } from "typebox";

const WriteBody = exact({
  fields: Type.Record(Type.String({ pattern: FIELD_NAME.source }), Type.String({ minLength: 1, maxLength: MAX_VALUE_BYTES }), {
    minProperties: 1,
    maxProperties: MAX_FIELDS,
  }),
  service: Type.Optional(Type.String({ maxLength: MAX_SERVICE })),
});
true satisfies Same<Static<typeof WriteBody>, SecretWrite>;
const writing = shaped(WriteBody);

/**
 * `/api/secrets`: list names (never values), write one secret, remove one. No route answers with
 * a value, and a failure says what kind it was, never what was sent.
 */
export class SecretsHttp {
  constructor(
    private readonly secrets: Secrets,
    private readonly logger: SafeLogger = silentLogger,
  ) {}

  async handle(request: IncomingMessage, response: ServerResponse, path: string): Promise<void> {
    try {
      if (path === "/api/secrets" && request.method === "GET")
        return sendJson(response, 200, { secrets: this.secrets.list() } satisfies SecretsList);
      const named = /^\/api\/secrets\/([^/]+)$/.exec(path);
      const name = named && decodeURIComponent(named[1]!);
      if (!name || !SECRET_NAME.test(name)) return sendJson(response, 404, { error: "not-found" });
      if (request.method === "PUT") {
        this.secrets.write(name, writing(await body(request, 4 * MAX_FIELDS * MAX_VALUE_BYTES)));
        return sendJson(response, 200, { ok: true });
      }
      if (request.method === "DELETE") {
        this.secrets.remove(name);
        return sendJson(response, 200, { ok: true });
      }
      return sendJson(response, 404, { error: "not-found" });
    } catch (error) {
      logFailure(this.logger, request, error);
      sendJson(response, statusOf(error), { error: failure(error) });
    }
  }
}
