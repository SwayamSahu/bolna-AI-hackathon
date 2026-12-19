"use client";

import Script from "next/script";

// Let JSX accept Bolna's custom element.
declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      "bolna-widget": { [attribute: string]: string };
    }
  }
}

const WIDGET_SRC = "https://cdn.jsdelivr.net/gh/bolna-ai/web-call@v3.1.0/dist/bolna-widget.min.js";

/**
 * Browser test calls with the Bolna web widget. `public-key` is a Bolna widget key
 * (pk_…): it is designed to live in page HTML and can only start web calls within the
 * key's limits and allowed domains. It is NOT the BOLNA_API_KEY used for phone calls.
 */
export function BolnaWidget({ agentId, publicKey }: { agentId: string; publicKey: string }) {
  return (
    <>
      <Script src={WIDGET_SRC} strategy="afterInteractive" />
      <bolna-widget agent-id={agentId} public-key={publicKey} variant="pill"></bolna-widget>
    </>
  );
}
