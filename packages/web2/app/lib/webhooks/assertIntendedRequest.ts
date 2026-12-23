import { json } from "@tanstack/react-start";

const MAX_AGE_MS = 5 * 60 * 1000;

interface Webhook {
  meta: { extensionId: string };
  request: { id: string; createdAt: string };
}

const handledRequests = new Map<string, number>();

/**
 * The signature only proves that mittwald sent the webhook to some extension.
 * Every delivery, including retries, has its own request ID and creation date.
 */
export const assertIntendedRequest = ({ meta, request }: Webhook) => {
  if (meta.extensionId !== process.env.EXTENSION_ID) {
    throw json({ message: "Wrong extension" }, { status: 400 });
  }

  const now = Date.now();
  const createdAt = Date.parse(request.createdAt);
  if (!(Math.abs(now - createdAt) <= MAX_AGE_MS)) {
    throw json({ message: "Request expired" }, { status: 400 });
  }

  for (const [id, expiresAt] of handledRequests) {
    if (expiresAt < now) {
      handledRequests.delete(id);
    }
  }
  if (handledRequests.has(request.id)) {
    throw json({ message: "Request already handled" }, { status: 400 });
  }
  handledRequests.set(request.id, createdAt + MAX_AGE_MS);
};
