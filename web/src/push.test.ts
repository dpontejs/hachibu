import { afterEach, describe, expect, it, vi } from "vitest";
import { desligarPush } from "./push";

afterEach(() => {
  // @ts-expect-error: some só neste teste
  delete navigator.serviceWorker;
  vi.unstubAllGlobals();
});

describe("desligarPush", () => {
  it("ao sair da conta: cancela o descanso, tira o aparelho da conta e cancela a inscrição", async () => {
    const unsubscribe = vi.fn(async () => true);
    vi.stubGlobal("PushManager", function PushManager() {});
    vi.stubGlobal("Notification", { permission: "granted" });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        ready: Promise.resolve({
          pushManager: { getSubscription: async () => ({ endpoint: "https://web.push.apple.com/x", unsubscribe }) },
        }),
      },
    });
    const chamadas: { url: string; method?: string; body?: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        chamadas.push({ url: String(url), method: init?.method, body: init?.body as string | undefined });
        return new Response(null, { status: 204 });
      }),
    );
    await desligarPush();
    expect(chamadas.map((c) => `${c.method} ${c.url}`)).toEqual([
      "DELETE /api/push/descanso",
      "DELETE /api/push/inscricao",
    ]);
    expect(JSON.parse(chamadas[1].body!)).toEqual({ endpoint: "https://web.push.apple.com/x" });
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("sem suporte a push não faz nada", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    await desligarPush();
    expect(f).not.toHaveBeenCalled();
  });
});
