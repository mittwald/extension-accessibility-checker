import puppeteer, { type Browser, type LaunchOptions } from "puppeteer";
import type { Pa11yOptions } from "pa11y";
import { logger } from "../logger.js";
import { PublicProxy } from "./PublicProxy.js";

const puppeteerLaunchOptions: LaunchOptions = {
  args: [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--headless",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--disable-accelerated-2d-canvas",
    "--no-first-run",
    "--no-zygote",
  ],
  headless: true,
};

/** Launches a browser that can only reach public addresses. */
export const launchBrowser = async (): Promise<{
  browser: Browser;
  proxy: PublicProxy;
}> => {
  const proxy = await PublicProxy.start();
  try {
    const browser = await puppeteer.launch({
      ...puppeteerLaunchOptions,
      args: [
        ...(puppeteerLaunchOptions.args ?? []),
        `--proxy-server=${proxy.url}`,
        // By default, Chrome connects to loopback addresses without the proxy
        "--proxy-bypass-list=<-loopback>",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      ],
    });
    browser.once("disconnected", () => proxy.close());
    return { browser, proxy };
  } catch (e) {
    proxy.close();
    throw e;
  }
};

export const pa11yLogger = (url: string): Pa11yOptions["log"] => {
  const pallyLogger = logger.child({ module: "Pa11y", url });
  return {
    debug: (m: string) => pallyLogger.debug(m),
    error: (m: string) => pallyLogger.error(m),
    info: (m: string) => pallyLogger.info(m),
    log: (m: string) => pallyLogger.debug(m),
  };
};
