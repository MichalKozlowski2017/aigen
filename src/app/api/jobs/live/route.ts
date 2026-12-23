import { after } from "next/server";
import { requireStudioApiAuth } from "@/lib/studio/api-auth";
import { getQueue } from "@/lib/studio/comfy-client";
import { getComfyUrlAsync } from "@/lib/studio/config";
import { CLIENT_ID_PATTERN } from "@/lib/studio/schemas";
import { buildPlan, JobTracker, type Graph, type JobInit } from "@/lib/studio/timeline";
import { estimate, loadTimings, recordTimings } from "@/lib/studio/timings";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Kończymy przed limitem funkcji; przeglądarka sama łączy się ponownie. */
const STREAM_MS = 280_000;
const PING_MS = 10_000;
const MIN_GAP_MS = 250;

type QueueRow = [number, string, Graph, { client_id?: string }?];

async function findJob(promptId: string): Promise<QueueRow | null> {
  const queue = (await getQueue()) as { queue_running?: QueueRow[]; queue_pending?: QueueRow[] };
  return [...(queue.queue_running ?? []), ...(queue.queue_pending ?? [])].find((r) => r[1] === promptId) ?? null;
}

/**
 * Postęp na żywo (SSE). ComfyUI wysyła kroki tylko do klienta, który zlecił zadanie,
 * a przeglądarce z innej domeny odmawia (403), dlatego słucha serwer.
 * ?client= identyfikator podany przy zlecaniu; ?prompt= dołączenie do trwającego zadania.
 */
export async function GET(request: Request) {
  const denied = await requireStudioApiAuth();
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  let clientId = params.get("client");
  const promptId = params.get("prompt");
  if (promptId) {
    clientId = (await findJob(promptId).catch(() => null))?.[3]?.client_id ?? null;
    // 204: EventSource nie ponawia połączenia.
    if (!clientId) return new Response(null, { status: 204 });
  } else if (!clientId || !CLIENT_ID_PATTERN.test(clientId)) {
    return new Response("Zły identyfikator", { status: 400 });
  }

  const url = new URL(await getComfyUrlAsync());
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/ws`;
  url.search = `clientId=${encodeURIComponent(clientId!)}`;

  const saves: Promise<unknown>[] = [];
  after(async () => {
    await Promise.allSettled(saves);
  });

  const encoder = new TextEncoder();
  let stop = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let tracker: JobTracker | null = null;
      let graph: Promise<Graph | null> = Promise.resolve(null);
      let sendTimer: ReturnType<typeof setTimeout> | null = null;
      let lastSent = 0;
      const socket = new WebSocket(url);

      const write = (text: string) => {
        if (!closed) controller.enqueue(encoder.encode(text));
      };
      const send = (event: string, data: unknown) =>
        write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      const flush = () => {
        if (sendTimer) clearTimeout(sendTimer);
        sendTimer = null;
        lastSent = Date.now();
        if (tracker?.started) send("state", tracker.snapshot(lastSent));
      };
      const ping = setInterval(() => write(": ping\n\n"), PING_MS);
      const limit = setTimeout(() => stop(), STREAM_MS);
      stop = () => {
        if (closed) return;
        closed = true;
        clearInterval(ping);
        clearTimeout(limit);
        if (sendTimer) clearTimeout(sendTimer);
        socket.close();
        try {
          controller.close();
        } catch {
          /* przeglądarka już się rozłączyła */
        }
      };

      const describe = async (id: string): Promise<Graph | null> => {
        const [row, timings] = await Promise.all([
          findJob(id).catch(() => null),
          loadTimings().catch(() => null),
        ]);
        if (!row) return null;
        const nodes = buildPlan(row[2]);
        const init: JobInit = {
          promptId: id,
          video: Object.values(row[2]).some((n) => /SaveVideo|VHS_VideoCombine/.test(n.class_type ?? "")),
          nodes,
          estimates: timings ? estimate(timings, row[2], nodes) : {},
        };
        send("init", init);
        flush();
        return row[2];
      };
      const follow = (id: string) => {
        tracker = new JobTracker(id);
        graph = describe(id);
      };
      if (promptId) follow(promptId);

      write("retry: 1000\n\n");
      socket.addEventListener("open", () => send("ready", {}));
      socket.addEventListener("close", () => stop());
      socket.addEventListener("error", () => stop());
      socket.addEventListener("message", (event) => {
        // Binarne wiadomości to podglądy klatek.
        if (closed || typeof event.data !== "string") return;
        const msg = JSON.parse(event.data) as { type?: string; data?: Record<string, unknown> };
        const id = msg.data?.prompt_id;
        if (typeof id !== "string") return;
        if (tracker?.promptId !== id) follow(id);
        const now = Date.now();
        const current = tracker!;
        if (!current.handle(msg, now)) return;
        if (current.ended) {
          flush();
          if (current.succeeded) {
            saves.push(graph.then((g) => (g ? recordTimings(g, current.samples) : undefined)));
          }
        } else if (now - lastSent >= MIN_GAP_MS && !current.between) {
          flush();
        } else {
          sendTimer ??= setTimeout(flush, Math.min(MIN_GAP_MS, Math.max(50, MIN_GAP_MS - (now - lastSent))));
        }
      });
    },
    cancel() {
      stop();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
