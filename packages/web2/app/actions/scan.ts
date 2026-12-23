import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ScanModel, ScanProfileModel } from "extension-a11y-checker-storage";
import { scheduleScan } from "./commons.js";
import { dbMiddleware, profileAuthorizeMiddleware } from "./middleware.js";

export const startScan = createServerFn({ method: "POST" })
  .middleware([dbMiddleware, profileAuthorizeMiddleware])
  .validator(z.object({ profileId: z.string() }))
  .handler(async ({ data: { profileId } }) => {
    if (!(await ScanProfileModel.claimScanStart(profileId))) {
      return;
    }
    if (await ScanModel.hasDueScan(profileId)) {
      return;
    }
    await scheduleScan(profileId);
  });
