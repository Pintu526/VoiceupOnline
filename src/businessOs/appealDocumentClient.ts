import { getCurrentSupporterIdentity } from "../supporterAuth.ts";
import { getVoiceupSupabaseClient } from "../voiceupSupabaseClient.ts";

export interface ArchivedAppealDocument {
  id: string;
  storageBucket: "campaign-private";
  storagePath: string;
  documentVersion: number;
  mimeType: "application/pdf" | "text/plain;charset=utf-8";
  locale: "en" | "hi" | "or";
  byteSize: number;
  sha256Hash: string;
  isCanvasRasterized: boolean;
  accessibilityNote: string;
  createdAt: string;
}

function getStorageClient() {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const url = env?.VITE_SUPABASE_URL;
  const anonKey = env?.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("appeal_doc_backend_unavailable");
  return getVoiceupSupabaseClient(url, anonKey);
}

function errMsg(error: unknown, fallback: string): string {
  return error && typeof error === "object" && "message" in error && typeof (error as { message?: unknown }).message === "string"
    ? (error as { message: string }).message
    : fallback;
}

async function computeSha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function archiveAppealDocument(input: {
  appealId: string;
  blob: Blob;
  mimeType: "application/pdf" | "text/plain;charset=utf-8";
  locale: "en" | "hi" | "or";
  isCanvasRasterized: boolean;
}): Promise<ArchivedAppealDocument> {
  const actor = await getCurrentSupporterIdentity();
  if (!actor) throw new Error("appeal_doc_auth_required");
  const client = getStorageClient();
  const ext = input.mimeType === "application/pdf" ? "pdf" : "txt";
  const storagePath = `appeals/${actor.id}/${input.appealId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  const sha256Hash = await computeSha256Hex(input.blob);

  const { error: uploadErr } = await client.storage
    .from("campaign-private")
    .upload(storagePath, input.blob, { contentType: input.mimeType, upsert: false });
  if (uploadErr) {
    throw new Error(errMsg(uploadErr, "appeal_doc_upload_failed"));
  }

  const { data, error } = await client.rpc("voiceup_register_appeal_document", {
    p_appeal_id: input.appealId,
    p_storage_path: storagePath,
    p_mime_type: input.mimeType,
    p_locale: input.locale,
    p_byte_size: input.blob.size,
    p_sha256_hash: sha256Hash,
    p_is_canvas_rasterized: input.isCanvasRasterized
  });
  if (error || !data) {
    await client.storage.from("campaign-private").remove([storagePath]).catch(() => undefined);
    throw new Error(errMsg(error, "appeal_doc_register_failed"));
  }
  return data as ArchivedAppealDocument;
}

export async function listArchivedAppealDocuments(appealId: string): Promise<ArchivedAppealDocument[]> {
  const actor = await getCurrentSupporterIdentity();
  if (!actor) throw new Error("appeal_doc_auth_required");
  const { data, error } = await getStorageClient().rpc("voiceup_list_appeal_documents", {
    p_appeal_id: appealId
  });
  if (error || !Array.isArray(data)) throw new Error(errMsg(error, "appeal_doc_list_failed"));
  return data as ArchivedAppealDocument[];
}

export async function createSignedAppealDownloadUrl(storagePath: string, expiresInSeconds = 120): Promise<string> {
  const { data, error } = await getStorageClient().storage
    .from("campaign-private")
    .createSignedUrl(storagePath, expiresInSeconds);
  if (error || !data?.signedUrl) throw new Error(errMsg(error, "appeal_doc_signed_url_failed"));
  return data.signedUrl;
}
