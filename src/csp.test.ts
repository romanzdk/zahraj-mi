import { describe, expect, it } from "vitest";
import { buildCsp } from "./csp";

describe("buildCsp", () => {
  it("allows only own origins, GoatCounter, and minimal runtime directives by default", () => {
    const csp = buildCsp();
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self' https://gc.zgo.at https://challenges.cloudflare.com;");
    expect(csp).toContain("frame-src https://challenges.cloudflare.com;");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("worker-src 'self' blob:;");
    expect(csp).toContain("manifest-src 'self';");
    expect(csp).toContain("connect-src 'self' https://zahrajmi.goatcounter.com;");
    expect(csp).not.toContain("frame-ancestors");
  });

  it("adds only the origin of VITE_AI_API_URL to connect-src when configured", () => {
    const csp = buildCsp("https://ai.example.com/some/path/");
    expect(csp).toContain("connect-src 'self' https://zahrajmi.goatcounter.com https://ai.example.com;");
    expect(csp).not.toContain("/some/path");
  });

  it("ignores empty or whitespace VITE_AI_API_URL", () => {
    expect(buildCsp("")).toBe(buildCsp());
    expect(buildCsp("   ")).toBe(buildCsp());
  });
});
