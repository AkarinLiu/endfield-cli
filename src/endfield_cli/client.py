"""Endfield API HTTP 客户端."""

from typing import Any, Optional

import httpx

from .config import config


class EndfieldClient:
    """Endfield API 客户端，封装认证和请求逻辑."""

    def __init__(self, base_url: Optional[str] = None) -> None:
        self.base_url = (base_url or config.base_url).rstrip("/")
        self._client: Optional[httpx.Client] = None

    @property
    def client(self) -> httpx.Client:
        if self._client is None:
            self._client = httpx.Client(
                base_url=self.base_url,
                timeout=30.0,
                headers={"User-Agent": "endfield-cli/0.1.0"},
            )
        return self._client

    def _get_auth_headers(self) -> dict[str, str]:
        """根据当前认证模式构建请求头."""
        headers = {}
        mode = config.auth_mode

        if mode == "anonymous":
            if token := config.anonymous_token:
                headers["X-Anonymous-Token"] = token
        elif mode == "jwt":
            if token := config.access_token:
                headers["Authorization"] = f"Bearer {token}"
        elif mode == "apikey":
            if key := config.api_key:
                headers["X-API-Key"] = key

        # 游戏数据凭证（可选，查询个人数据时需要）
        if ft := config.framework_token:
            headers["X-Framework-Token"] = ft

        return headers

    def request(
        self,
        method: str,
        path: str,
        *,
        params: Optional[dict] = None,
        json: Optional[dict] = None,
        extra_headers: Optional[dict] = None,
        timeout: Optional[float] = None,
    ) -> dict[str, Any]:
        """发送 API 请求，返回解析后的 JSON 响应."""
        headers = self._get_auth_headers()
        if extra_headers:
            headers.update(extra_headers)

        response = self.client.request(
            method=method,
            url=path,
            params=params,
            json=json,
            headers=headers,
            timeout=timeout,
        )
        response.raise_for_status()
        data = response.json()
        return data

    def get(self, path: str, **kwargs: Any) -> dict[str, Any]:
        return self.request("GET", path, **kwargs)

    def post(self, path: str, **kwargs: Any) -> dict[str, Any]:
        return self.request("POST", path, **kwargs)

    def put(self, path: str, **kwargs: Any) -> dict[str, Any]:
        return self.request("PUT", path, **kwargs)

    def delete(self, path: str, **kwargs: Any) -> dict[str, Any]:
        return self.request("DELETE", path, **kwargs)

    def close(self) -> None:
        if self._client:
            self._client.close()
            self._client = None


# 全局客户端实例
client = EndfieldClient()
