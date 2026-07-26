/**
 * Butterbase storage client — presigned upload/download flow.
 * Server-side only (uses the app's service API key `bb_sk_...`, so uploads
 * have no per-user association — matches "Service key: Full access to all
 * files" in the cached docs).
 *
 * IMPORTANT — verified against the Butterbase platform docs
 * "API Reference / Storage API": storage routes live at the API **origin**,
 * NOT under `/v1/{app_id}/...` like the Data/AI-Meetings/Integrations APIs:
 *
 *   POST /storage/{app_id}/upload             (request a presigned upload URL)
 *   GET  /storage/{app_id}/download/{object_id}  (request a presigned download URL)
 *   GET  /storage/{app_id}/objects             (list)
 *   DELETE /storage/{app_id}/{object_id}       (delete)
 *
 * This issue's own spec guessed `POST {api}/storage/upload-url` — wrong path
 * shape AND wrong base (our `BUTTERBASE_API_URL` already embeds `/v1/{app_id}`;
 * storage needs the bare origin + `/storage/{app_id}/...` instead). Corrected
 * here, same way `src/lib/auth/session.ts` already strips `/v1/{app_id}` back
 * to the origin for the JWKS URL (`new URL(apiUrl).origin`).
 */
import { getConfig } from "@/config";

export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageError";
  }
}

interface ButterbaseStorageConfig {
  apiUrl: string;
  appId: string;
  apiKey: string;
}

function requireConfig(): ButterbaseStorageConfig {
  const cfg = getConfig();
  if (!cfg.storage.butterbase) {
    throw new StorageError("STORAGE_BACKEND=butterbase requires BUTTERBASE_API_URL / BUTTERBASE_APP_ID / BUTTERBASE_API_KEY");
  }
  return cfg.storage.butterbase;
}

function storageOrigin(apiUrl: string): string {
  return new URL(apiUrl).origin;
}

/**
 * Upload a document's bytes to Butterbase storage: request a presigned PUT
 * URL, upload the bytes, and return the `object_id` to persist as
 * `documents.storage_key`.
 */
export async function putDocument(filename: string, contentType: string, bytes: Uint8Array): Promise<string> {
  const { apiUrl, appId, apiKey } = requireConfig();
  const base = storageOrigin(apiUrl);

  const presignRes = await fetch(`${base}/storage/${appId}/upload`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ filename, contentType, sizeBytes: bytes.byteLength, public: false }),
  });
  if (!presignRes.ok) {
    const body = await presignRes.text().catch(() => "");
    throw new StorageError(`Butterbase storage upload request failed: HTTP ${presignRes.status} ${body}`);
  }
  const presign = (await presignRes.json()) as { uploadUrl: string; objectId: string };

  const putRes = await fetch(presign.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: bytes,
  });
  if (!putRes.ok) {
    throw new StorageError(`Butterbase storage PUT to the presigned URL failed: HTTP ${putRes.status}`);
  }

  return presign.objectId;
}

/** Mint a fresh presigned GET URL for a previously-uploaded object. */
export async function getDocumentUrl(objectId: string): Promise<string> {
  const { apiUrl, appId, apiKey } = requireConfig();
  const base = storageOrigin(apiUrl);

  const res = await fetch(`${base}/storage/${appId}/download/${encodeURIComponent(objectId)}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new StorageError(`Butterbase storage download request failed: HTTP ${res.status} ${body}`);
  }
  const data = (await res.json()) as { downloadUrl: string };
  return data.downloadUrl;
}
