import { json } from "@tanstack/react-start";
import { createFileRoute } from "@tanstack/react-router";
import schema from "../../../lib/webhooks/schemas/instanceUpdated.js";
import { assertContextType } from "../../../lib/webhooks/helpers.js";
import { ContextModel } from "extension-a11y-checker-storage";
import { assertValidSignature } from "../../../lib/webhooks/verifySignature.js";
import { assertIntendedRequest } from "../../../lib/webhooks/assertIntendedRequest.js";
import { logger } from "../../../logger.js";
import {
  assertValidationSuccess,
  handleAPIError,
} from "../../../api/helpers.js";

export const Route = createFileRoute("/api/webhooks/instance-updated")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          logger.debug("webhook received: instance-updated");
          await assertValidSignature(request);

          const parseResult = await schema.safeParseAsync(await request.json());
          assertValidationSuccess(parseResult);

          const { data } = parseResult;
          assertContextType(data.context);
          assertIntendedRequest(data);

          const update = await ContextModel.update(data.context.id);
          if (update.modifiedCount === 0) {
            return json({ message: "Project not found" }, { status: 404 });
          }

          return json({ message: "ok" }, { status: 200 });
        } catch (e) {
          return handleAPIError(e);
        }
      },
    },
  },
});
