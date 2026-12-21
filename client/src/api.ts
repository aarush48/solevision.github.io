// Small typed fetch wrapper for the SoleVision AI backend.
export class ApiError extends Error {
  status: number;
  data: any;
  constructor(message: string, status: number, data: any = null) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function api<T = any>(path: string, options: RequestInit & { json?: any } = {}): Promise<T> {
  const { json, headers, ...rest } = options;
  const opts: RequestInit = { credentials: 'include', ...rest, headers: { ...(headers || {}) } };
  if (json !== undefined) {
    opts.body = JSON.stringify(json);
    (opts.headers as Record<string, string>)['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, opts);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data);
  }
  return data as T;
}

/** Upload one image with real progress (XHR upload progress events). */
export function uploadImage(
  modelId: string,
  angle: string,
  file: File,
  opts: { onProgress?: (pct: number) => void; replaceUploadId?: string } = {}
): Promise<{ upload: Upload }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/models/${modelId}/uploads`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && opts.onProgress) opts.onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onerror = () => reject(new ApiError('Network error while uploading', 0));
    xhr.onload = () => {
      let data: any = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        opts.onProgress?.(100);
        resolve(data);
      } else {
        reject(new ApiError(data?.error || `Upload failed (${xhr.status})`, xhr.status, data));
      }
    };
    const fd = new FormData();
    fd.append('angle', angle);
    if (opts.replaceUploadId) fd.append('replace_upload_id', opts.replaceUploadId);
    fd.append('image', file);
    xhr.send(fd);
  });
}

export interface Quality {
  ok: boolean;
  score: number;
  blocking?: boolean;
  issues: string[];
  width?: number;
  height?: number;
  sharpness?: number;
  brightness?: number;
  contrast?: number;
}

export interface Upload {
  id: string;
  model_id: string;
  angle: string;
  original_name: string;
  bytes: number;
  width: number;
  height: number;
  quality: Quality;
  bg_status: 'pending' | 'done' | 'failed';
  bg_error?: string | null;
  created_at: string;
  url: string;
  bg_url: string | null;
}

export interface Job {
  id: string;
  model_id: string;
  status: 'queued' | 'running' | 'ready' | 'failed' | 'cancelled';
  stage: string;
  stage_label: string;
  stage_progress: number;
  progress: number;
  message: string;
  error: string | null;
  attempts: number;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  log_tail?: string;
  model_number?: string;
  product_name?: string;
}

export interface ShareLink {
  id: string;
  token: string;
  label: string;
  expires_at: string | null;
  revoked: boolean;
  view_count: number;
  last_viewed_at: string | null;
  created_at: string;
  url: string;
  active: boolean;
}

export interface ColourVariant {
  name: string;
  hex: string;
}

export interface Model {
  id: string;
  model_number: string;
  product_name: string;
  material: string;
  colour: string;
  size: string;
  category: string;
  description: string;
  status: 'draft' | 'processing' | 'ready' | 'failed';
  created_at: string;
  updated_at: string;
  created_by_name: string;
  thumbnail_url: string | null;
  model_url: string | null;
  glb_bytes: number;
  tri_count: number;
  vert_count: number;
  texture_res: number;
  engine: string;
  engine_meta: Record<string, any>;
  dimensions: {
    length_mm: number | null;
    width_mm: number | null;
    height_mm: number | null;
    weight_g: number | null;
    note: string;
    calibrated: boolean;
  };
  colour_variants: ColourVariant[];
  sizes: string[];
  last_error: string | null;
  upload_count: number;
  share_count: number;
  latest_job: Job | null;
  uploads?: Upload[];
  shares?: ShareLink[];
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'employee';
  created_at?: string;
}

export const fmtDate = (iso: string | null | undefined, lang: string) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
};
export const fmtDateTime = (iso: string | null | undefined, lang: string) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
};
export const fmtBytes = (n: number) => {
  if (!n) return '—';
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};
