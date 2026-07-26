import { NextRequest, NextResponse } from "next/server";
import { ingestDocument, type ProgressEvent } from "@/lib/ingest/pipeline";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";
import { getConfig } from "@/config";
import { putDocument } from "@/lib/storage/butterbase";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * POST /api/ingest — multipart upload → ingest pipeline → SSE progress stream.
 * Accepts multipart/form-data with a "file" field (markdown text).
 * Returns a text/event-stream of ProgressEvents.
 */
export async function POST(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (session.role !== "admin") {
    return NextResponse.json({ error: "forbidden — admin only" }, { status: 403 });
  }

  const formData = await req.formData();
  const file = formData.get("file");
  if (!file || !(file instanceof File)) {
    return NextResponse.json({ error: "no file uploaded" }, { status: 400 });
  }

  const content = await file.text();
  const filename = file.name;
  const projectId = (formData.get("projectId") as string) ?? "video-delivery";
  const cfg = getConfig();

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: ProgressEvent) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };

      try {
        // Storage backend swap: local keeps the pre-existing
        // behavior (storage_key = filename, no network call — seed:reset
        // uses this same convention and must stay network-free). butterbase
        // uploads the raw bytes through the presigned-URL flow and uses the
        // returned object_id as storage_key instead.
        let storageKey = filename;
        if (cfg.storage.backend === "butterbase") {
          const bytes = new Uint8Array(await file.arrayBuffer());
          storageKey = await putDocument(filename, file.type || "text/plain", bytes);
        }

        const result = await ingestDocument(content, filename, projectId, send);

        // Persist the documents row (storage_key from above). The live route
        // didn't write this row at all before this issue — only seed:reset
        // did, for seeded docs — so this closes that gap for real uploads too.
        const appdata = await getAppData();
        (appdata as any).getDb().prepare(
          `INSERT OR REPLACE INTO documents (id, title, doc_type, project_key, storage_key, ingest_status, graph_document_id)
           VALUES (?, ?, 'wiki', ?, ?, 'done', ?)`,
        ).run(result.docId, filename, projectId, storageKey, result.docId);

        send({
          docId: result.docId,
          stage: "done",
          detail: `Complete: ${result.factCount} facts, ${result.entityCount} entities`,
          counts: { facts: result.factCount, entities: result.entityCount, chunks: result.chunkCount },
        });
        if (result.warnings.length > 0) {
          for (const w of result.warnings) {
            send({ docId: result.docId, stage: "warning", detail: w });
          }
        }
      } catch (e) {
        send({ docId: "unknown", stage: "error", detail: (e as Error).message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
