"""森空岛二维码的终端渲染工具（纯标准库，无第三方依赖）.

API 的 /login/endfield/qr 只返回 base64 PNG（1-bit 调色板位图），
不提供二维码文本内容，因此这里用 zlib 手工解码 PNG，
再按模块中心采样还原出 N×N 的二维码网格，最后用 Unicode 半块字符
（▀▄█）在终端中渲染，可直接用手机 App 扫码。
"""

from __future__ import annotations

import struct
import zlib

# 二维码网格的候选版本（模块数），标准 QR 版本为奇数
_CANDIDATE_N = range(21, 60, 2)
# 渲染时四周补充的白色静区（模块数）
_QUIET_ZONE = 2


def _paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def decode_qr_png(data: bytes) -> list[list[bool]]:
    """解码 1-bit 调色板 PNG，返回 bool 网格（True 表示黑色模块）.

    仅支持本 API 生成的格式：8-bit 深度为 1、颜色类型 3（调色板）的 PNG；
    其他格式（彩色/隔行扫描等）抛出 ValueError，由调用方兜底。
    """
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("不是有效的 PNG 文件")
    pos = 8
    width = height = depth = ctype = None
    idat = b""
    while pos < len(data):
        ln = struct.unpack(">I", data[pos : pos + 4])[0]
        typ = data[pos + 4 : pos + 8]
        chunk = data[pos + 8 : pos + 8 + ln]
        if typ == b"IHDR":
            width, height, depth, ctype = struct.unpack(">IIBB", chunk[:10])
        elif typ == b"IDAT":
            idat += chunk
        pos += 12 + ln
    if width is None or depth != 1 or ctype != 3:
        raise ValueError("不支持的 PNG 格式（需要 1-bit 调色板图片）")

    bpr = (width + 7) // 8
    raw = zlib.decompress(idat)
    if len(raw) != (bpr + 1) * height:
        raise ValueError("PNG 数据长度不匹配")
    prev = bytearray(bpr)
    grid: list[list[bool]] = []
    p = 0
    for _ in range(height):
        f = raw[p]
        p += 1
        row = bytearray(raw[p : p + bpr])
        p += bpr
        for x in range(bpr):
            a = row[x - 1] if x > 0 else 0
            b = prev[x]
            c = prev[x - 1] if x > 0 else 0
            if f == 1:
                row[x] = (row[x] + a) & 0xFF
            elif f == 2:
                row[x] = (row[x] + b) & 0xFF
            elif f == 3:
                row[x] = (row[x] + (a + b) // 2) & 0xFF
            elif f == 4:
                row[x] = (row[x] + _paeth(a, b, c)) & 0xFF
        prev = row
        # 调色板索引 1 为黑色（已验证）
        grid.append([bool((row[x // 8] >> (7 - x % 8)) & 1) for x in range(width)])
    return grid


def _content_bbox(grid: list[list[bool]]) -> tuple[int, int, int, int]:
    """返回黑色内容的包围盒 (min_x, min_y, max_x, max_y)，排除白色静区."""
    h, w = len(grid), len(grid[0])
    min_x, min_y, max_x, max_y = w, h, -1, -1
    for y in range(h):
        row = grid[y]
        for x in range(w):
            if row[x]:
                if x < min_x:
                    min_x = x
                if x > max_x:
                    max_x = x
                if y < min_y:
                    min_y = y
                if y > max_y:
                    max_y = y
    if max_x < 0:
        raise ValueError("二维码图片内容为空")
    return min_x, min_y, max_x, max_y


def _sample_grid(
    grid: list[list[bool]], n: int, bbox: tuple[int, int, int, int]
) -> list[list[bool]]:
    """按模块中心采样，把像素图还原成 N×N 的模块网格."""
    min_x, min_y, max_x, max_y = bbox
    bw = max_x - min_x + 1
    bh = max_y - min_y + 1
    out: list[list[bool]] = []
    for j in range(n):
        row = []
        sy = round(min_y + (j + 0.5) * bh / n)
        for i in range(n):
            sx = round(min_x + (i + 0.5) * bw / n)
            row.append(grid[sy][sx])
        out.append(row)
    return out


def _score_grid(g: list[list[bool]]) -> int:
    """按 QR 结构元素（定位图形、时序图形、固定暗模块）给网格打分."""
    n = len(g)
    score = 0

    def cell(x: int, y: int) -> bool:
        return g[y][x]

    def finder_ok(x0: int, y0: int) -> bool:
        for dy in range(7):
            for dx in range(7):
                border = dx in (0, 6) or dy in (0, 6)
                center = 2 <= dx <= 4 and 2 <= dy <= 4
                if cell(x0 + dx, y0 + dy) != (border or center):
                    return False
        return True

    for x0, y0 in ((0, 0), (n - 7, 0), (0, n - 7)):
        if finder_ok(x0, y0):
            score += 49
    # 时序图形：第 6 行 / 第 6 列，从 (8,6)/(6,8) 起黑白交替
    for i in range(8, n - 8):
        if cell(i, 6) == ((i - 8) % 2 == 0):
            score += 1
        if cell(6, i) == ((i - 8) % 2 == 0):
            score += 1
    # 固定暗模块（右下角附近）
    if cell(n - 8, n - 1):
        score += 1
    return score


def to_grid(grid: list[list[bool]]) -> list[list[bool]]:
    """把 API 返回的像素位图还原为 N×N 模块网格（自动探测版本）.

    优先选择结构评分最高的版本；若多个版本得分相同，取较小的 N
    （zxing 实测该 API 生成的二维码为 37 模块）。
    """
    bbox = _content_bbox(grid)
    best_n, best_score = 0, -1
    for n in _CANDIDATE_N:
        g = _sample_grid(grid, n, bbox)
        s = _score_grid(g)
        if s > best_score:
            best_n, best_score = n, s
    if best_n == 0:
        raise ValueError("无法识别二维码结构")
    return _sample_grid(grid, best_n, bbox)


def render_qr(grid: list[list[bool]], ascii_fallback: bool = False) -> list[str]:
    """把模块网格渲染成终端文本.

    默认用 Unicode 半块字符（▀▄█，两行并一行，高度 ≈ ceil(N/2)）；
    若终端不支持这些字符（如 GBK 代码页），传 ``ascii_fallback=True``
    改用 #/空格（每个模块占 2 列）。
    """
    n = len(grid)
    size = n + _QUIET_ZONE * 2
    canvas = [[False] * size for _ in range(size)]
    for j in range(n):
        for i in range(n):
            canvas[j + _QUIET_ZONE][i + _QUIET_ZONE] = grid[j][i]

    if ascii_fallback:
        return ["".join("##" if canvas[y][x] else "  " for x in range(size)) for y in range(size)]

    lines: list[str] = []
    for y in range(0, size, 2):
        top = canvas[y]
        bottom = canvas[y + 1] if y + 1 < size else [False] * size
        line = []
        for x in range(size):
            t, b = top[x], bottom[x]
            if t and b:
                line.append("\u2588")  # █
            elif t:
                line.append("\u2580")  # ▀
            elif b:
                line.append("\u2584")  # ▄
            else:
                line.append(" ")
        lines.append("".join(line))
    return lines
