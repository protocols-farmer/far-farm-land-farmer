// src/lib/api/client.ts
//
// The one way the frontend talks to the Far Farm Land API.
//
// - Auth lives in httpOnly cookies set by the API. JavaScript never sees a token, so
//   every request just sends the cookies (credentials: "include").
// - 401 ACCESS_TOKEN_EXPIRED: the access token (15 min) ran out. We call
//   POST /auth/refresh ONCE and retry the request ONCE. Requests that fail at the
//   same moment share that single refresh: the API rotates refresh tokens and treats
//   a reused one as theft, so parallel refreshes must never happen.
// - 401 SESSION_REVOKED (logout elsewhere, password change, ...), or a refresh that
//   fails: the session is over. The registered handler clears the user everywhere.
// - Every error becomes an ApiError with the API's own code and friendly message.
//
// Every feature goes through this file (TanStack Query hooks in lib/features/*/*Queries.ts).

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000/api/v1";

/** The error body every API error uses: { error: { code, message, ... } }. */
type ApiErrorBody = {
  code?: string;
  message?: string;
  fields?: Record<string, string[] | undefined>;
  retryAfterSeconds?: number;
  requestId?: string;
  bannedUntil?: string | null;
  reason?: string | null;
  /** ACCOUNT_BANNED: a one-time code to see or send an appeal (/appeals), or null. */
  appealToken?: string | null;
  /** ACCOUNT_PENDING_DELETION: when the account goes for good, and the one-time token to keep it. */
  deleteAfter?: string;
  restoreToken?: string;
  /** MAINTENANCE_MODE: the admin's note about the maintenance, or null. */
  maintenanceMessage?: string | null;
};

export class ApiError extends Error {
  /** HTTP status, or 0 when the API could not be reached at all. */
  readonly status: number;
  /** The API's machine-readable code, e.g. "INVALID_CREDENTIALS". */
  readonly code: string;
  /** Per-field messages for VALIDATION_FAILED and similar, keyed by field name. */
  readonly fields: Record<string, string[] | undefined>;
  readonly retryAfterSeconds: number | null;
  readonly body: ApiErrorBody;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message ?? "Something went wrong. Please try again.");
    this.name = "ApiError";
    this.status = status;
    this.code = body.code ?? "UNKNOWN_ERROR";
    this.fields = body.fields ?? {};
    this.retryAfterSeconds = body.retryAfterSeconds ?? null;
    this.body = body;
  }
}

export const isApiError = (error: unknown): error is ApiError => error instanceof ApiError;

/** Friendly text for any error thrown by a request. */
export const getErrorMessage = (
  error: unknown,
  fallback = "Something went wrong. Please try again.",
): string => {
  if (isApiError(error)) return error.message;
  return fallback;
};

// ---------------------------------------------------------------- session end

export type SessionEndReason = "expired" | "revoked" | "banned";

let sessionEndedHandler: ((reason: SessionEndReason) => void) | null = null;

/** Called once by QueryProvider: what to do when the session is over. */
export const setSessionEndedHandler = (handler: (reason: SessionEndReason) => void) => {
  sessionEndedHandler = handler;
};

export const endSession = (reason: SessionEndReason) => {
  sessionEndedHandler?.(reason);
};

// ---------------------------------------------------------------- low level

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** A JSON body. */
  json?: unknown;
  /** A raw body (image uploads) with its own Content-Type. */
  body?: Blob;
  /**
   * A multipart body (posts, guide sections, journey entries). The browser writes the
   * Content-Type itself, with the boundary, so none is set here. A FormData can be sent
   * twice, so the refresh-and-retry below works with it too.
   */
  formData?: FormData;
  contentType?: string;
  signal?: AbortSignal;
};

const send = async (path: string, options: RequestOptions): Promise<Response> => {
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  } else if (options.body !== undefined) {
    headers["Content-Type"] = options.contentType ?? options.body.type;
    body = options.body;
  } else if (options.formData !== undefined) {
    body = options.formData;
  }

  try {
    return await fetch(`${API_URL}${path}`, {
      method: options.method ?? "GET",
      credentials: "include",
      headers,
      body,
      signal: options.signal,
      // Auth data is personal: never let the browser cache serve it.
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    console.error(`[api] ${options.method ?? "GET"} ${path} could not reach the API`, error);
    throw new ApiError(0, {
      code: "NETWORK_ERROR",
      message: "We couldn't reach Far Farm Land. Check your connection and try again.",
    });
  }
};

const readBody = async (response: Response): Promise<unknown> => {
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) return null;
  try {
    return await response.json();
  } catch (error) {
    // Cancelled while the body was still arriving (a newer fetch of the same data
    // replaced this one): not a broken answer, so pass the cancellation on.
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    console.error(`[api] ${response.url} returned JSON that could not be read`, error);
    return null;
  }
};

const toApiError = (response: Response, data: unknown): ApiError => {
  const body =
    data && typeof data === "object" && "error" in data
      ? ((data as { error: ApiErrorBody }).error ?? {})
      : {};
  if (response.status >= 500 && body.requestId) {
    console.error(`[api] ${response.url} failed with ${response.status}, requestId=${body.requestId}`);
  }
  return new ApiError(response.status, body);
};

// ---------------------------------------------------------------- refresh

let refreshInFlight: Promise<ApiError | null> | null = null;

/** POST /auth/refresh, shared by every caller waiting at the same time. null = ok. */
export const refreshSession = (): Promise<ApiError | null> => {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const response = await send("/auth/refresh", { method: "POST" });
    if (response.ok) return null;
    return toApiError(response, await readBody(response));
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
};

// ---------------------------------------------------------------- public

/**
 * Calls the API and returns the parsed JSON body, or throws an ApiError.
 * Handles an expired access token by refreshing once and retrying once.
 */
export const apiRequest = async <T>(path: string, options: RequestOptions = {}): Promise<T> => {
  let response = await send(path, options);

  if (response.status === 401) {
    const first = toApiError(response, await readBody(response));

    if (first.code === "SESSION_REVOKED") {
      endSession("revoked");
      throw first;
    }

    if (first.code !== "ACCESS_TOKEN_EXPIRED") throw first;

    const refreshError = await refreshSession();
    if (refreshError) {
      endSession(refreshError.code === "ACCOUNT_BANNED" ? "banned" : "expired");
      throw refreshError;
    }

    response = await send(path, options);
    if (response.status === 401) {
      const second = toApiError(response, await readBody(response));
      endSession(second.code === "SESSION_REVOKED" ? "revoked" : "expired");
      throw second;
    }
  }

  const data = await readBody(response);
  if (!response.ok) throw toApiError(response, data);
  return data as T;
};

// ---------------------------------------------------------------- uploads

type UploadResult = { status: number; data: unknown };

const sendUpload = (
  path: string,
  file: Blob,
  onProgress: (percent: number) => void,
): Promise<UploadResult> =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `${API_URL}${path}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      let data: unknown = null;
      if ((xhr.getResponseHeader("content-type") ?? "").includes("application/json")) {
        try {
          data = JSON.parse(xhr.responseText);
        } catch (error) {
          console.error(`[api] PUT ${path} returned JSON that could not be read`, error);
        }
      }
      resolve({ status: xhr.status, data });
    };
    xhr.onerror = () => {
      console.error(`[api] PUT ${path} could not reach the API`);
      reject(
        new ApiError(0, {
          code: "NETWORK_ERROR",
          message: "We couldn't reach Far Farm Land. Check your connection and try again.",
        }),
      );
    };
    xhr.send(file);
  });

const uploadError = (status: number, data: unknown): ApiError => {
  const body =
    data && typeof data === "object" && "error" in data
      ? ((data as { error: ApiErrorBody }).error ?? {})
      : {};
  return new ApiError(status, body);
};

/**
 * PUT a raw image (Content-Type image/jpeg, png or webp, no multipart) and report
 * progress. fetch can't report upload progress, so this uses XMLHttpRequest, with the
 * same refresh-once-and-retry rule as apiRequest.
 */
export const apiUpload = async <T>(
  path: string,
  file: Blob,
  onProgress: (percent: number) => void,
): Promise<T> => {
  let result = await sendUpload(path, file, onProgress);

  if (result.status === 401) {
    const first = uploadError(result.status, result.data);
    if (first.code === "SESSION_REVOKED") {
      endSession("revoked");
      throw first;
    }
    if (first.code !== "ACCESS_TOKEN_EXPIRED") throw first;

    const refreshError = await refreshSession();
    if (refreshError) {
      endSession(refreshError.code === "ACCOUNT_BANNED" ? "banned" : "expired");
      throw refreshError;
    }
    onProgress(0);
    result = await sendUpload(path, file, onProgress);
    if (result.status === 401) {
      const second = uploadError(result.status, result.data);
      endSession(second.code === "SESSION_REVOKED" ? "revoked" : "expired");
      throw second;
    }
  }

  if (result.status < 200 || result.status >= 300) throw uploadError(result.status, result.data);
  return result.data as T;
};
