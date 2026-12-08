export type OtpChannel = "sms" | "email" | "whatsapp";

export interface OtpProviderSendResult {
  requestId: string;
}

export interface OtpProviderVerifyResult {
  identifier: string;
}

export interface OtpProvider {
  readonly name: string;
  send(identifier: string): Promise<OtpProviderSendResult>;
  verify(requestId: string, code: string): Promise<OtpProviderVerifyResult>;
}

export type OtpProviderErrorCode =
  | "provider_configuration_error"
  | "provider_request_failed"
  | "provider_invalid_response"
  | "invalid_otp";

export class OtpProviderError extends Error {
  readonly code: OtpProviderErrorCode;

  constructor(code: OtpProviderErrorCode) {
    super(code);
    this.name = "OtpProviderError";
    this.code = code;
  }
}

export interface Msg91OtpProviderConfig {
  authKey: string;
  widgetId: string;
  baseUrl?: string;
}

type FetchImplementation = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface Msg91Response {
  type?: unknown;
  message?: unknown;
}

function successMessage(payload: Msg91Response): string | null {
  if (payload.type !== "success" || typeof payload.message !== "string") return null;
  const message = payload.message.trim();
  return message || null;
}

async function readMsg91Response(response: Response): Promise<Msg91Response> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new OtpProviderError("provider_invalid_response");
  }
  if (!response.ok || !payload || typeof payload !== "object") {
    throw new OtpProviderError("provider_request_failed");
  }
  return payload as Msg91Response;
}

export function normalizeOtpIdentifier(channel: OtpChannel, value: string, country = ""): string {
  if (channel === "email") return String(value || "").trim().toLowerCase();

  const raw = String(value || "").trim();
  let digits = raw.replace(/\D/g, "");
  const isIndia = String(country || "").trim().toLowerCase() === "india";
  if (isIndia && /^0[6-9][0-9]{9}$/.test(digits)) digits = `91${digits.slice(1)}`;
  if (isIndia && /^[6-9][0-9]{9}$/.test(digits)) digits = `91${digits}`;
  return digits;
}

export function isValidOtpIdentifier(channel: OtpChannel, identifier: string): boolean {
  return channel === "email"
    ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier)
    : /^[0-9]{8,15}$/.test(identifier);
}

export function createMsg91OtpProvider(
  config: Msg91OtpProviderConfig,
  fetchImplementation: FetchImplementation = fetch
): OtpProvider {
  const authKey = config.authKey.trim();
  const widgetId = config.widgetId.trim();
  const baseUrl = (config.baseUrl ?? "https://api.msg91.com/api/v5/widget").replace(/\/$/, "");
  if (!authKey || !widgetId) throw new OtpProviderError("provider_configuration_error");

  async function post(path: string, body: Record<string, string>): Promise<Msg91Response> {
    let response: Response;
    try {
      response = await fetchImplementation(`${baseUrl}/${path}`, {
        method: "POST",
        headers: {
          authkey: authKey,
          "content-type": "application/json"
        },
        body: JSON.stringify(body)
      });
    } catch {
      throw new OtpProviderError("provider_request_failed");
    }
    return await readMsg91Response(response);
  }

  return {
    name: "msg91",
    async send(identifier: string) {
      const deliveryIdentifier = identifier.replace(/^\+(?=[1-9][0-9]{7,14}$)/, "");
      const payload = await post("sendOtp", { widgetId, identifier: deliveryIdentifier });
      const requestId = successMessage(payload);
      if (!requestId) throw new OtpProviderError("provider_request_failed");
      return { requestId };
    },
    async verify(requestId: string, code: string) {
      const verified = await post("verifyOtp", { widgetId, reqId: requestId, otp: code });
      const accessToken = successMessage(verified);
      if (!accessToken) throw new OtpProviderError("invalid_otp");

      // The access token is deliberately kept only on the stack. MSG91 makes
      // this validation one-time, which adds provider-side replay protection.
      const identified = await post("verifyAccessToken", { "access-token": accessToken });
      const identifier = successMessage(identified);
      if (!identifier) throw new OtpProviderError("provider_invalid_response");
      return { identifier };
    }
  };
}

export function isInvalidOtpProviderCode(error: unknown): boolean {
  return error instanceof OtpProviderError && error.code === "invalid_otp";
}
