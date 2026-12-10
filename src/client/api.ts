import type { ColumnMapping } from "../shared/types.js";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}

let onUnauthorized = () => {};

export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(path, { ...init, headers, credentials: "same-origin" });
  if (res.status === 401 && path !== "/api/login") {
    onUnauthorized();
    throw new ApiError(401, "Sign in required.");
  }
  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error || res.statusText);
  return data;
}

export type UploadSummary = {
  id: string;
  filename: string;
  headers: string[];
  sample: Record<string, string>[];
  rowCount: number;
  mapping: ColumnMapping;
  rowIdWarning: string | null;
};

export type Estimate = {
  total: number;
  cached: number;
  missingAddress: number;
  billable: number;
  estimatedUsd: number;
  needsGeocode: number;
  breakdown: {
    metadataUsd: number;
    streetViewUsd: number;
    satelliteUsd: number;
    gptUsd: number;
    geocodeUsd: number;
    perPropertyUsd: number;
  };
  reference: string;
};

export type Job = {
  id: string;
  uploadId: string;
  filename: string;
  status: string;
  pauseReason: string | null;
  total: number;
  doneCount: number;
  errorCount: number;
  cacheCount: number;
  spendUsd: number;
  maxSpendUsd: number;
  concurrency: number;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  geocodeNotice: string | null;
};

export type ResultRow = {
  id: number;
  rowIndex: number;
  distressRowId: string;
  displayAddress: string;
  apn: string;
  status: string;
  score: number | null;
  confidence: string | null;
  reasons: string[];
  roof: string | null;
  yard: string | null;
  exterior: string | null;
  vacantSigns: boolean | null;
  imageSource: string | null;
  propertyType: string | null;
  isSingleFamily: boolean | null;
  sfrFlag: string | null;
  fromCache: boolean;
  error: string | null;
  attempts: number;
  streetviewUrl: string | null;
  satelliteUrl: string | null;
};

export type RowQuery = {
  page?: number;
  pageSize?: number;
  sort?: "score" | "confidence" | "address" | "row";
  dir?: "asc" | "desc";
  minScore?: string;
  maxScore?: string;
  confidence?: string;
  imageSource?: string;
  q?: string;
  sfr?: "single_family" | "not_single_family" | "not_visible" | "all";
};

export const api = {
  me: () => request<{ ok: boolean; accuracyNote: string }>("/api/me"),
  login: (password: string) =>
    request<{ ok: boolean }>("/api/login", { method: "POST", body: JSON.stringify({ password }) }),
  logout: () => request<{ ok: boolean }>("/api/logout", { method: "POST" }),
  upload: async (file: File) => {
    const body = new FormData();
    body.append("file", file);
    return request<UploadSummary>("/api/uploads", { method: "POST", body });
  },
  estimate: (uploadId: string, mapping: ColumnMapping) =>
    request<Estimate>(`/api/uploads/${uploadId}/estimate`, {
      method: "POST",
      body: JSON.stringify({ mapping }),
    }),
  jobs: () => request<{ jobs: Job[] }>("/api/jobs"),
  createJob: (input: { uploadId: string; mapping: ColumnMapping; maxSpendUsd: number; concurrency: number }) =>
    request<{ job: Job }>("/api/jobs", { method: "POST", body: JSON.stringify(input) }),
  job: async (id: string) => (await request<{ job: Job; accuracyNote: string }>(`/api/jobs/${id}`)),
  rows: (id: string, query: RowQuery) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value != null && value !== "") params.set(key, String(value));
    }
    return request<{ page: number; pageSize: number; total: number; rows: ResultRow[] }>(
      `/api/jobs/${id}/rows?${params.toString()}`,
    );
  },
  pause: (id: string) => request<{ job: Job }>(`/api/jobs/${id}/pause`, { method: "POST" }),
  resume: (id: string, maxSpendUsd: number) =>
    request<{ job: Job }>(`/api/jobs/${id}/resume`, {
      method: "POST",
      body: JSON.stringify({ maxSpendUsd }),
    }),
  cancel: (id: string) => request<{ job: Job }>(`/api/jobs/${id}/cancel`, { method: "POST" }),
};
