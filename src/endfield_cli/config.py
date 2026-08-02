"""Endfield API 配置管理."""

import json
import os
from pathlib import Path
from typing import Optional

import keyring

APP_NAME = "endfield-cli"
SERVICE_NAME = "endfield-api"
CONFIG_DIR = Path.home() / ".config" / "endfield"
CONFIG_FILE = CONFIG_DIR / "config.json"

DEFAULT_BASE_URL = "https://end-api.shallow.ink"


class Config:
    """管理 Endfield CLI 配置和凭证."""

    def __init__(self) -> None:
        self.config_dir = CONFIG_DIR
        self.config_file = CONFIG_FILE
        self._ensure_config()

    def _ensure_config(self) -> None:
        """确保配置目录和文件存在."""
        self.config_dir.mkdir(parents=True, exist_ok=True)
        if not self.config_file.exists():
            self._save({})

    def _load(self) -> dict:
        """加载配置."""
        try:
            with open(self.config_file, "r", encoding="utf-8") as f:
                return json.load(f)
        except (json.JSONDecodeError, FileNotFoundError):
            return {}

    def _save(self, data: dict) -> None:
        """保存配置."""
        with open(self.config_file, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)

    # ---- Base URL ----

    @property
    def base_url(self) -> str:
        return self._load().get("base_url", DEFAULT_BASE_URL)

    @base_url.setter
    def base_url(self, url: str) -> None:
        data = self._load()
        data["base_url"] = url.rstrip("/")
        self._save(data)

    # ---- Anonymous Token ----

    @property
    def anonymous_token(self) -> Optional[str]:
        return self._load().get("anonymous_token")

    @anonymous_token.setter
    def anonymous_token(self, token: Optional[str]) -> None:
        data = self._load()
        if token:
            data["anonymous_token"] = token
        else:
            data.pop("anonymous_token", None)
        self._save(data)

    # ---- JWT Access Token ----

    @property
    def access_token(self) -> Optional[str]:
        return keyring.get_password(SERVICE_NAME, "access_token")

    @access_token.setter
    def access_token(self, token: Optional[str]) -> None:
        if token:
            keyring.set_password(SERVICE_NAME, "access_token", token)
        else:
            try:
                keyring.delete_password(SERVICE_NAME, "access_token")
            except keyring.errors.PasswordDeleteError:
                pass

    # ---- API Key ----

    @property
    def api_key(self) -> Optional[str]:
        return keyring.get_password(SERVICE_NAME, "api_key")

    @api_key.setter
    def api_key(self, key: Optional[str]) -> None:
        if key:
            keyring.set_password(SERVICE_NAME, "api_key", key)
        else:
            try:
                keyring.delete_password(SERVICE_NAME, "api_key")
            except keyring.errors.PasswordDeleteError:
                pass

    # ---- Framework Token ----

    @property
    def framework_token(self) -> Optional[str]:
        return keyring.get_password(SERVICE_NAME, "framework_token")

    @framework_token.setter
    def framework_token(self, token: Optional[str]) -> None:
        if token:
            keyring.set_password(SERVICE_NAME, "framework_token", token)
        else:
            try:
                keyring.delete_password(SERVICE_NAME, "framework_token")
            except keyring.errors.PasswordDeleteError:
                pass

    # ---- Auth mode ----

    @property
    def auth_mode(self) -> str:
        """当前认证模式: anonymous, jwt, apikey."""
        return self._load().get("auth_mode", "anonymous")

    @auth_mode.setter
    def auth_mode(self, mode: str) -> None:
        if mode not in ("anonymous", "jwt", "apikey"):
            raise ValueError(f"无效的认证模式: {mode}")
        data = self._load()
        data["auth_mode"] = mode
        self._save(data)

    # ---- Convenience ----

    def clear_all(self) -> None:
        """清除所有凭证."""
        self.anonymous_token = None
        self.access_token = None
        self.api_key = None
        self.framework_token = None
        self.auth_mode = "anonymous"


# 全局配置实例
config = Config()
