import { createServerFn } from "@tanstack/react-start";
import { authenticateMiddleware } from "./middleware.js";
import { assertStatus, MittwaldAPIV2Client } from "@mittwald/api-client";
import { z } from "zod";
import * as cheerio from "cheerio";
import { BasicAcceptedElems, CheerioAPI } from "cheerio";
import { AnyNode } from "domhandler";
import { setResponseStatus } from "@tanstack/react-start/server";

export const getDomains = createServerFn({
  method: "GET",
})
  .middleware([authenticateMiddleware])
  .handler(async ({ context }) => {
    const client = MittwaldAPIV2Client.newWithToken(context.apiToken);
    const domains = await client.domain.ingressListIngresses({});
    assertStatus(domains, 200);
    return domains.data;
  });

function extractLinks($: CheerioAPI, el: BasicAcceptedElems<AnyNode>) {
  return $(el)
    .find("a")
    .map((_, a) => {
      const href = $(a).attr("href");
      return href ? resolveUrl(href) : null;
    })
    .get()
    .filter(Boolean);
}

function resolveUrl(relative: string) {
  if (relative.startsWith("/") && !relative.startsWith("/#")) {
    return relative;
  }
  return null;
}

export const getPathsFromMenu = createServerFn({
  method: "GET",
})
  .middleware([authenticateMiddleware])
  .validator(z.string())
  .handler(async ({ data: domain }) => {
    if (!domain) return null;
    try {
      const { fetchPublicPage } = await import(
        "../lib/fetchPublicPage.server.js"
      );
      const $ = cheerio.load(await fetchPublicPage(domain));

      const navLinks: string[] = [];

      // === STRATEGY 1: <nav> elements ===
      $("nav").each((_, nav) => {
        const links = extractLinks($, nav);
        navLinks.push(...links);
      });

      // === STRATEGY 2: [role="navigation"] ===
      if (navLinks.length === 0) {
        $('[role="navigation"]').each((_, nav) => {
          const links = extractLinks($, nav);
          navLinks.push(...links);
        });
      }

      // === STRATEGY 3: <ul> or <div> with at least 3 <a> ===
      if (navLinks.length === 0) {
        $("ul, div").each((_, el) => {
          const links = extractLinks($, el);
          navLinks.push(...links);
        });
      }

      return navLinks;
    } catch (error: unknown) {
      // The message may reveal details about the network, keep it on the server
      console.error(
        "getPathsFromMenu failed",
        error instanceof Error ? error.message : error,
      );
      setResponseStatus(412);
      throw new Error("Error reading paths from menu");
    }
  });
