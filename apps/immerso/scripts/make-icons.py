#!/usr/bin/env python3
"""生成 PWA 图标（纯 Python PNG 编码，无第三方依赖）。

设计：深靛蓝圆角底 + 绿色声波三条（呼应「沉浸语」的声音主题）。
输出 public/icons/icon-192.png、icon-512.png、apple-touch-icon.png。
"""
import struct
import zlib
import os

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'icons')

BG = (11, 16, 38)        # #0b1026 深夜书房底色
BG_LIGHT = (28, 38, 86)  # 中心微亮
GREEN = (74, 222, 128)   # #4ade80 品牌绿
GREEN_DIM = (34, 160, 92)


def rounded_rect_mask(x, y, size, radius_ratio=0.22):
    """圆角矩形内的像素返回 True。"""
    r = size * radius_ratio
    cx = cy = size / 2
    half = size / 2
    dx = abs(x + 0.5 - cx)
    dy = abs(y + 0.5 - cy)
    if dx > half or dy > half:
        return False
    if dx <= half - r or dy <= half - r:
        return True
    # 圆角区域：到圆心的距离
    ox = dx - (half - r)
    oy = dy - (half - r)
    return ox * ox + oy * oy <= r * r


def bar_mask(x, y, size, cx, half_width, top, bottom, radius_ratio=0.45):
    """垂直圆角条（声波）。"""
    if not (cx - half_width <= x + 0.5 <= cx + half_width):
        return False
    if not (top <= y + 0.5 <= bottom):
        return False
    r = min(half_width, (bottom - top) / 2) * radius_ratio
    # 上下端做圆角
    if y + 0.5 < top + r:
        dy = top + r - (y + 0.5)
        dx = abs(x + 0.5 - cx)
        if dx > half_width - r and dx * dx + dy * dy > r * r:
            return False
    if y + 0.5 > bottom - r:
        dy = (y + 0.5) - (bottom - r)
        dx = abs(x + 0.5 - cx)
        if dx > half_width - r and dx * dx + dy * dy > r * r:
            return False
    return True


def render(size):
    px = bytearray()
    cy = size / 2
    # 三条声波：中间高、两侧低
    bars = [
        (size * 0.30, size * 0.70, size * 0.20),   # cx_from, cx_to, 高度占比中心
    ]
    centers = [size * 0.30, size * 0.50, size * 0.70]
    heights = [size * 0.30, size * 0.52, size * 0.38]
    half_w = size * 0.055
    for y in range(size):
        row = bytearray()
        row.append(0)  # filter type: none
        for x in range(size):
            if not rounded_rect_mask(x, y, size):
                row.extend((0, 0, 0, 0))
                continue
            # 径向微亮背景
            d = ((x - cy) ** 2 + (y - cy) ** 2) ** 0.5 / (size * 0.72)
            t = max(0.0, 1.0 - d)
            bg = tuple(int(BG[i] + (BG_LIGHT[i] - BG[i]) * t) for i in range(3))
            color = bg
            alpha = 255
            for cx, h in zip(centers, heights):
                top = cy - h / 2
                bottom = cy + h / 2
                if bar_mask(x, y, size, cx, half_w, top, bottom):
                    # 中间条亮、两侧条暗一点，形成层次
                    color = GREEN if abs(cx - cy) < size * 0.05 else GREEN_DIM
                    break
            row.extend((color[0], color[1], color[2], alpha))
        px.extend(row)
    return bytes(px)


def chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)


def write_png(path, size):
    raw = render(size)
    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)  # 8bit RGBA
    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', ihdr)
    png += chunk(b'IDAT', zlib.compress(raw, 9))
    png += chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)
    print(f'{path} ({size}x{size}, {len(png)} bytes)')


if __name__ == '__main__':
    os.makedirs(OUT_DIR, exist_ok=True)
    write_png(os.path.join(OUT_DIR, 'icon-192.png'), 192)
    write_png(os.path.join(OUT_DIR, 'icon-512.png'), 512)
    write_png(os.path.join(OUT_DIR, 'apple-touch-icon.png'), 180)
