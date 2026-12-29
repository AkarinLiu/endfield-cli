/** Endfield API 配置管理. */
import { Entry } from "@napi-rs/keyring";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hasOwn, isRecord } from "./json.js";

export const APP_NAME = "endfield-cli";
export const SERVICE_NAME = "endfield-api";
export const CONFIG_DIR = path.join(os.homedir(), ".config", "endfield");
export const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");

export const DEFAULT_BASE_URL = "https://end-api.shallow.ink";

const FALLBACK_CREDENTIALS_FILE = path.join(CONFIG_DIR, "credentials.json");

function readFallbackCredentials(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(FALLBACK_CREDENTIALS_FILE, "utf8"));
    if (!isRecord(parsed)) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeFallbackCredentials(data: Record<string, string>): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(FALLBACK_CREDENTIALS_FILE, JSON.stringify(data, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    fs.chmodSync(FALLBACK_CREDENTIALS_FILE, 0o600);
  } catch {
    // Windows 上 chmod 可能不可用，忽略即可
  }
}

function removeFallbackCredential(name: string): void {
  const data = readFallbackCredentials();
  if (!hasOwn(data, name)) {
    return;
  }
  delete data[name];
  if (Object.keys(data).length === 0) {
    try {
      fs.unlinkSync(FALLBACK_CREDENTIALS_FILE);
    } catch {
      // 文件不存在时忽略
    }
    return;
  }
  writeFallbackCredentials(data);
}

function getSecret(name: string): string | null {
  try {
    const entry = new Entry(SERVICE_NAME, name);
    const value = entry.getPassword();
    if (value !== null && value !== "") {
      return value;
    }
  } catch {
    // 系统 keyring 不可用时回退到本地凭据文件
  }
  const fallback = readFallbackCredentials();
  const value = fallback[name];
  return typeof value === "string" && value !== "" ? value : null;
}

function setSecret(name: string, value: string): void {
  try {
    const entry = new Entry(SERVICE_NAME, name);
    entry.setPassword(value);
  } catch {
    const fallback = readFallbackCredentials();
    fallback[name] = value;
    writeFallbackCredentials(fallback);
    return;
  }
  removeFallbackCredential(name);
}

function deleteSecret(name: string): void {
  try {
    const entry = new Entry(SERVICE_NAME, name);
    entry.deletePassword();
  } catch {
    // 忽略删除失败（例如凭证不存在）
  }
  removeFallbackCredential(name);
}

export type AuthMode = "anonymous" | "jwt" | "apikey";

export class Config {
  readonly configDir = CONFIG_DIR;
  readonly configFile = CONFIG_FILE;

  constructor() {
    this.ensureConfig();
  }

  private ensureConfig(): void {
    fs.mkdirSync(this.configDir, { recursive: true });
    if (!fs.existsSync(this.configFile)) {
      this.save({});
    }
  }

  private load(): Record<string, unknown> {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.configFile, "utf8"));
      return isRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  private save(data: Record<string, unknown>): void {
    fs.mkdirSync(this.configDir, { recursive: true });
    fs.writeFileSync(this.configFile, JSON.stringify(data, null, 2), "utf8");
  }

  // ---- Base URL ----

  get baseUrl(): string {
    const value = this.load()["base_url"];
    return typeof value === "string" && value !== "" ? value : DEFAULT_BASE_URL;
  }

  set baseUrl(url: string) {
    const data = this.load();
    data["base_url"] = url.replace(/\/+$/, "");
    this.save(data);
  }

  // ---- Anonymous Token ----

  get anonymousToken(): string | null {
    const value = this.load()["anonymous_token"];
    return typeof value === "string" && value !== "" ? value : null;
  }

  set anonymousToken(token: string | null) {
    const data = this.load();
    if (token) {
      data["anonymous_token"] = token;
    } else {
      delete data["anonymous_token"];
    }
    this.save(data);
  }

  // ---- JWT Access Token ----

  get accessToken(): string | null {
    return getSecret("access_token");
  }

  set accessToken(token: string | null) {
    if (token) {
      setSecret("access_token", token);
    } else {
      deleteSecret("access_token");
    }
  }

  // ---- API Key ----

  get apiKey(): string | null {
    return getSecret("api_key");
  }

  set apiKey(key: string | null) {
    if (key) {
      setSecret("api_key", key);
    } else {
      deleteSecret("api_key");
    }
  }

  // ---- Framework Token ----

  get frameworkToken(): string | null {
    return getSecret("framework_token");
  }

  set frameworkToken(token: string | null) {
    if (token) {
      setSecret("framework_token", token);
    } else {
      deleteSecret("framework_token");
    }
  }

  // ---- Auth mode ----

  get authMode(): AuthMode {
    const mode = this.load()["auth_mode"];
    if (mode === "jwt" || mode === "apikey" || mode === "anonymous") {
      return mode;
    }
    return "anonymous";
  }

  set authMode(mode: AuthMode) {
    if (mode !== "anonymous" && mode !== "jwt" && mode !== "apikey") {
      throw new Error(`无效的认证模式: ${String(mode)}`);
    }
    const data = this.load();
    data["auth_mode"] = mode;
    this.save(data);
  }

  // ---- Convenience ----

  clearAll(): void {
    this.anonymousToken = null;
    this.accessToken = null;
    this.apiKey = null;
    this.frameworkToken = null;
    this.authMode = "anonymous";
  }
}

// 全局配置实例
export const config = new Config();
