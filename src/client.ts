/** Endfield API HTTP 客户端. */
import { config } from "./config.js";
import { isRecord, type JsonRecord } from "./json.js";
import { VERSION } from "./version.js";

export interface HttpResponseLike {
  readonly status: number;
  readonly statusText: string;
  readonly bodyText: string;
  json(): unknown;
}

export class HttpStatusError extends Error {
  readonly response: HttpResponseLike;

  constructor(method: string, url: string, response: HttpResponseLike) {
    super(`${response.status} ${response.statusText} for ${method} ${url}`);
    this.name = "HttpStatusError";
    this.response = response;
  }
}

export class RequestError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "RequestError";
  }
}

export type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  params?: Record<string, QueryValue>;
  json?: unknown;
  extraHeaders?: Record<string, string>;
  timeout?: number;
}

export class EndfieldClient {
  private readonly overrideBaseUrl: string | null;

  constructor(baseUrl?: string) {
    this.overrideBaseUrl = baseUrl ? baseUrl.replace(/\/+$/, "") : null;
  }

  get baseUrl(): string {
    return (this.overrideBaseUrl ?? config.baseUrl).replace(/\/+$/, "");
  }

  private getAuthHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    const mode = config.authMode;

    if (mode === "anonymous") {
      const token = config.anonymousToken;
      if (token) {
        headers["X-Anonymous-Token"] = token;
      }
    } else if (mode === "jwt") {
      const token = config.accessToken;
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }
    } else if (mode === "apikey") {
      const key = config.apiKey;
      if (key) {
        headers["X-API-Key"] = key;
      }
    }

    // 游戏数据凭证（可选，查询个人数据时需要）
    const frameworkToken = config.frameworkToken;
    if (frameworkToken) {
      headers["X-Framework-Token"] = frameworkToken;
    }

    return headers;
  }

  async request(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<JsonRecord> {
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    let url = `${this.baseUrl}${normalizedPath}`;
    if (options.params) {
      const search = new URLSearchParams();
      for (const [key, value] of Object.entries(options.params)) {
        if (value === undefined || value === null) {
          continue;
        }
        search.set(key, String(value));
      }
      const query = search.toString();
      if (query) {
        url += (url.includes("?") ? "&" : "?") + query;
      }
    }

    const headers: Record<string, string> = {
      "User-Agent": `endfield-cli/${VERSION}`,
      ...this.getAuthHeaders(),
      ...(options.extraHeaders ?? {}),
    };

    let body: string | undefined;
    if (options.json !== undefined) {
      body = JSON.stringify(options.json);
      headers["Content-Type"] = "application/json";
    }

    const timeoutMs = (options.timeout ?? 30) * 1000;
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new RequestError(message, { cause: error });
    }

    const bodyText = await response.text();
    if (!response.ok) {
      const responseLike: HttpResponseLike = {
        status: response.status,
        statusText: response.statusText,
        bodyText,
        json(): unknown {
          try {
            return JSON.parse(bodyText);
          } catch {
            throw new SyntaxError("响应不是有效的 JSON");
          }
        },
      };
      throw new HttpStatusError(method, url, responseLike);
    }

    if (bodyText === "") {
      return {};
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      throw new Error(`API 返回了无效的 JSON: ${bodyText.slice(0, 100)}`);
    }
    if (isRecord(parsed)) {
      return parsed;
    }
    return { data: parsed };
  }

  get(path: string, options?: RequestOptions): Promise<JsonRecord> {
    return this.request("GET", path, options);
  }

  post(path: string, options?: RequestOptions): Promise<JsonRecord> {
    return this.request("POST", path, options);
  }

  put(path: string, options?: RequestOptions): Promise<JsonRecord> {
    return this.request("PUT", path, options);
  }

  delete(path: string, options?: RequestOptions): Promise<JsonRecord> {
    return this.request("DELETE", path, options);
  }

  close(): void {
    // fetch 无持久连接需要显式关闭
  }
}

// 全局客户端实例
export const client = new EndfieldClient();
