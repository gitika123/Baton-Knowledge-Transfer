import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { putDocument, getDocumentUrl, StorageError } from "@/lib/storage/butterbase";
import { _resetConfigCache } from "@/config";

const ENV_KEYS = ["STORAGE_BACKEND", "BUTTERBASE_API_URL", "BUTTERBASE_APP_ID", "BUTTERBASE_API_KEY"] as const;

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("Butterbase storage client", () => {
  let originalFetch: typeof fetch;
  let originalEnv: Record<string, string | undefined>;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    originalEnv = {};
    for (const k of ENV_KEYS) originalEnv[k] = process.env[k];

    process.env.STORAGE_BACKEND = "butterbase";
    process.env.BUTTERBASE_API_URL = "https://api.butterbase.ai/v1/app_test";
    process.env.BUTTERBASE_APP_ID = "app_test";
    process.env.BUTTERBASE_API_KEY = "bb_sk_test";
    _resetConfigCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const k of ENV_KEYS) {
      if (originalEnv[k] === undefined) delete process.env[k];
      else process.env[k] = originalEnv[k];
    }
    _resetConfigCache();
  });

  it("putDocument: requests a presigned upload, PUTs the bytes, and returns objectId", async () => {
    const presignRes = jsonRes({
      uploadUrl: "https://storage.example.com/presigned-put",
      objectKey: "app_test/svc/uuid_notes.md",
      objectId: "obj-123",
      expiresIn: 300,
    });
    const putRes = new Response(null, { status: 200 });
    const fetchMock = vi.fn().mockResolvedValueOnce(presignRes).mockResolvedValueOnce(putRes);
    globalThis.fetch = fetchMock as any;

    const bytes = new TextEncoder().encode("# Notes\n\nHello");
    const objectId = await putDocument("notes.md", "text/markdown", bytes);

    expect(objectId).toBe("obj-123");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [presignUrl, presignInit] = fetchMock.mock.calls[0];
    expect(presignUrl).toBe("https://api.butterbase.ai/storage/app_test/upload");
    expect(presignInit.method).toBe("POST");
    expect(presignInit.headers.Authorization).toBe("Bearer bb_sk_test");
    const body = JSON.parse(presignInit.body);
    expect(body).toEqual({ filename: "notes.md", contentType: "text/markdown", sizeBytes: bytes.byteLength, public: false });

    const [putUrl, putInit] = fetchMock.mock.calls[1];
    expect(putUrl).toBe("https://storage.example.com/presigned-put");
    expect(putInit.method).toBe("PUT");
    expect(putInit.headers["Content-Type"]).toBe("text/markdown");
    expect(putInit.body).toBe(bytes);
  });

  it("putDocument: throws StorageError when the presign request fails", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("nope", { status: 500 }));
    globalThis.fetch = fetchMock as any;

    await expect(putDocument("notes.md", "text/markdown", new Uint8Array())).rejects.toThrow(StorageError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("putDocument: throws StorageError when the presigned PUT fails", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ uploadUrl: "https://storage.example.com/put", objectId: "obj-1" }))
      .mockResolvedValueOnce(new Response("boom", { status: 403 }));
    globalThis.fetch = fetchMock as any;

    await expect(putDocument("notes.md", "text/markdown", new Uint8Array())).rejects.toThrow(StorageError);
  });

  it("getDocumentUrl: requests a presigned download URL from the correct route", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes({ downloadUrl: "https://storage.example.com/get", filename: "notes.md", expiresIn: 3600 }));
    globalThis.fetch = fetchMock as any;

    const url = await getDocumentUrl("obj-123");

    expect(url).toBe("https://storage.example.com/get");
    const [reqUrl, reqInit] = fetchMock.mock.calls[0];
    expect(reqUrl).toBe("https://api.butterbase.ai/storage/app_test/download/obj-123");
    expect(reqInit.headers.Authorization).toBe("Bearer bb_sk_test");
  });

  it("getDocumentUrl: throws StorageError on a non-ok response", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("not found", { status: 404 }));
    globalThis.fetch = fetchMock as any;

    await expect(getDocumentUrl("missing")).rejects.toThrow(StorageError);
  });

  it("throws StorageError (never silently proceeds) if called while STORAGE_BACKEND=local", async () => {
    process.env.STORAGE_BACKEND = "local";
    _resetConfigCache();
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;

    await expect(putDocument("notes.md", "text/markdown", new Uint8Array())).rejects.toThrow(StorageError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
