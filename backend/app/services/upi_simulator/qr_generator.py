"""
Minimal, dependency-free ISO/IEC 18004 Byte-mode QR code SVG generator (Versions 1..12, EC Level M).
"""

from __future__ import annotations

# GF(256) with primitive polynomial 0x11D
_GF_EXP = [0] * 512
_GF_LOG = [0] * 256
_x = 1
for _i in range(255):
    _GF_EXP[_i] = _x
    _GF_LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _GF_EXP[_i] = _GF_EXP[_i - 255]


def _gf_mul(a: int, b: int) -> int:
    if a == 0 or b == 0:
        return 0
    return _GF_EXP[_GF_LOG[a] + _GF_LOG[b]]


def _rs_generator_poly(degree: int) -> list[int]:
    poly = [1]
    for i in range(degree):
        next_poly = [0] * (len(poly) + 1)
        factor = _GF_EXP[i]
        for j, coeff in enumerate(poly):
            next_poly[j] ^= coeff
            next_poly[j + 1] ^= _gf_mul(coeff, factor)
        poly = next_poly
    return poly


def _rs_compute_ecc(data: list[int], ec_count: int) -> list[int]:
    gen = _rs_generator_poly(ec_count)
    res = list(data) + [0] * ec_count
    for i in range(len(data)):
        factor = res[i]
        if factor != 0:
            for j in range(len(gen)):
                res[i + j] ^= _gf_mul(gen[j], factor)
    return res[len(data) :]


# Version metadata for EC Level M: (total_codewords, ec_per_block, blocks_g1, data_g1, blocks_g2, data_g2, alignment_centers)
_VERSION_SPEC_M: dict[int, tuple[int, int, int, int, int, int, list[int]]] = {
    1: (26, 10, 1, 16, 0, 0, []),
    2: (44, 16, 1, 28, 0, 0, [6, 18]),
    3: (70, 26, 1, 44, 0, 0, [6, 22]),
    4: (100, 18, 2, 32, 0, 0, [6, 26]),
    5: (134, 24, 2, 43, 0, 0, [6, 30]),
    6: (172, 16, 4, 27, 0, 0, [6, 34]),
    7: (196, 18, 4, 31, 0, 0, [6, 22, 38]),
    8: (242, 22, 2, 38, 2, 39, [6, 24, 42]),
    9: (292, 22, 3, 36, 2, 37, [6, 26, 46]),
    10: (346, 26, 4, 43, 1, 44, [6, 28, 50]),
    11: (404, 30, 1, 50, 4, 51, [6, 30, 54]),
    12: (466, 22, 6, 36, 2, 37, [6, 32, 58]),
}

_REMAINDER_BITS = {
    1: 0, 2: 7, 3: 7, 4: 7, 5: 7, 6: 7,
    7: 0, 8: 0, 9: 0, 10: 0, 11: 0, 12: 0,
}


def _select_version(byte_len: int) -> int:
    for version in range(1, 13):
        _, _, b1, d1, b2, d2, _ = _VERSION_SPEC_M[version]
        total_data_bytes = b1 * d1 + b2 * d2
        count_bits = 8 if version <= 9 else 16
        capacity_bytes = (total_data_bytes * 8 - 4 - count_bits) // 8
        if byte_len <= capacity_bytes:
            return version
    raise ValueError("QR payload exceeds Version 12 Level M capacity.")


def _encode_codewords(payload_bytes: bytes, version: int) -> list[int]:
    _, ec_per_block, b1, d1, b2, d2, _ = _VERSION_SPEC_M[version]
    total_data_bytes = b1 * d1 + b2 * d2

    bits: list[int] = []

    def push_bits(val: int, length: int) -> None:
        for shift in range(length - 1, -1, -1):
            bits.append((val >> shift) & 1)

    push_bits(0b0100, 4)  # Byte mode indicator
    push_bits(len(payload_bytes), 8 if version <= 9 else 16)
    for byte in payload_bytes:
        push_bits(byte, 8)

    max_bits = total_data_bytes * 8
    terminator_len = min(4, max_bits - len(bits))
    push_bits(0, terminator_len)
    while len(bits) % 8 != 0:
        bits.append(0)

    data_bytes = [
        int("".join(str(b) for b in bits[i : i + 8]), 2) for i in range(0, len(bits), 8)
    ]
    pad_cycle = (0xEC, 0x11)
    pad_idx = 0
    while len(data_bytes) < total_data_bytes:
        data_bytes.append(pad_cycle[pad_idx % 2])
        pad_idx += 1

    # Split into RS blocks
    data_blocks: list[list[int]] = []
    ec_blocks: list[list[int]] = []
    offset = 0
    for count, block_len in ((b1, d1), (b2, d2)):
        for _ in range(count):
            blk = data_bytes[offset : offset + block_len]
            offset += block_len
            data_blocks.append(blk)
            ec_blocks.append(_rs_compute_ecc(blk, ec_per_block))

    # Interleave data & EC codewords
    interleaved: list[int] = []
    max_data_len = max(len(b) for b in data_blocks)
    for i in range(max_data_len):
        for blk in data_blocks:
            if i < len(blk):
                interleaved.append(blk[i])
    for i in range(ec_per_block):
        for ec in ec_blocks:
            interleaved.append(ec[i])
    return interleaved


def _draw_finder(grid: list[list[int | None]], is_func: list[list[bool]], r0: int, c0: int) -> None:
    size = len(grid)
    for dr in range(-1, 8):
        for dc in range(-1, 8):
            r, c = r0 + dr, c0 + dc
            if not (0 <= r < size and 0 <= c < size):
                continue
            if 0 <= dr <= 6 and 0 <= dc <= 6:
                dark = (
                    dr in (0, 6)
                    or dc in (0, 6)
                    or (2 <= dr <= 4 and 2 <= dc <= 4)
                )
            else:
                dark = False
            grid[r][c] = 1 if dark else 0
            is_func[r][c] = True


def _draw_alignment(grid: list[list[int | None]], is_func: list[list[bool]], cr: int, cc: int) -> None:
    for dr in range(-2, 3):
        for dc in range(-2, 3):
            dark = max(abs(dr), abs(dc)) != 1
            grid[cr + dr][cc + dc] = 1 if dark else 0
            is_func[cr + dr][cc + dc] = True


def _format_bits_m(mask: int) -> int:
    # EC Level M = 00
    data = (0b00 << 3) | mask
    rem = data << 10
    gen = 0b10100110111
    for bit in range(14, 9, -1):
        if (rem >> bit) & 1:
            rem ^= gen << (bit - 10)
    return ((data << 10) | rem) ^ 0b101010000010010


def _version_bits(version: int) -> int:
    rem = version << 12
    gen = 0b1111100100101
    for bit in range(17, 11, -1):
        if (rem >> bit) & 1:
            rem ^= gen << (bit - 12)
    return (version << 12) | rem


def _apply_format_and_version(grid: list[list[int]], mask: int, version: int) -> None:
    size = len(grid)
    fmt = _format_bits_m(mask)
    for i in range(15):
        bit = (fmt >> i) & 1
        # Vertical strip: bottom-left (bits 14..8) and top-left (bits 0..7)
        if i < 6:
            grid[i][8] = bit
        elif i < 8:
            grid[i + 1][8] = bit
        else:
            grid[size - 15 + i][8] = bit

        # Horizontal strip: top-left (bits 14..8) and top-right (bits 0..7)
        if i < 8:
            grid[8][size - 1 - i] = bit
        elif i == 8:
            grid[8][7] = bit
        else:
            grid[8][14 - i] = bit

    if version >= 7:
        vbits = _version_bits(version)
        for i in range(18):
            bit = (vbits >> i) & 1
            a = size - 11 + (i % 3)
            b = i // 3
            grid[b][a] = bit
            grid[a][b] = bit


def _mask_condition(mask: int, r: int, c: int) -> bool:
    if mask == 0:
        return (r + c) % 2 == 0
    if mask == 1:
        return r % 2 == 0
    if mask == 2:
        return c % 3 == 0
    if mask == 3:
        return (r + c) % 3 == 0
    if mask == 4:
        return ((r // 2) + (c // 3)) % 2 == 0
    if mask == 5:
        return ((r * c) % 2 + (r * c) % 3) == 0
    if mask == 6:
        return (((r * c) % 2 + (r * c) % 3) % 2) == 0
    return (((r + c) % 2 + (r * c) % 3) % 2) == 0


def _penalty_score(grid: list[list[int]]) -> int:
    size = len(grid)
    score = 0

    # N1: runs of >= 5 same-color modules
    for r in range(size):
        run = 1
        for c in range(1, size):
            if grid[r][c] == grid[r][c - 1]:
                run += 1
            else:
                if run >= 5:
                    score += 3 + (run - 5)
                run = 1
        if run >= 5:
            score += 3 + (run - 5)

    for c in range(size):
        run = 1
        for r in range(1, size):
            if grid[r][c] == grid[r - 1][c]:
                run += 1
            else:
                if run >= 5:
                    score += 3 + (run - 5)
                run = 1
        if run >= 5:
            score += 3 + (run - 5)

    # N2: 2x2 blocks
    for r in range(size - 1):
        for c in range(size - 1):
            v = grid[r][c]
            if grid[r][c + 1] == v and grid[r + 1][c] == v and grid[r + 1][c + 1] == v:
                score += 3

    # N3: finder-like 1:1:3:1:1 patterns
    pat1 = (1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0)
    pat2 = (0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1)
    for r in range(size):
        for c in range(size - 10):
            seg = tuple(grid[r][c : c + 11])
            if seg == pat1 or seg == pat2:
                score += 40
    for c in range(size):
        for r in range(size - 10):
            seg = tuple(grid[r + k][c] for k in range(11))
            if seg == pat1 or seg == pat2:
                score += 40

    # N4: dark module ratio
    dark_count = sum(sum(row) for row in grid)
    total = size * size
    pct = (dark_count * 100) // total
    prev5 = (pct // 5) * 5
    next5 = prev5 + 5
    score += min(abs(prev5 - 50), abs(next5 - 50)) // 5 * 10
    return score


def generate_qr_matrix(data: str) -> list[list[int]]:
    payload = data.encode("utf-8")
    version = _select_version(len(payload))
    codewords = _encode_codewords(payload, version)
    size = 17 + 4 * version

    base: list[list[int | None]] = [[None] * size for _ in range(size)]
    is_func: list[list[bool]] = [[False] * size for _ in range(size)]

    _draw_finder(base, is_func, 0, 0)
    _draw_finder(base, is_func, 0, size - 7)
    _draw_finder(base, is_func, size - 7, 0)

    centers = _VERSION_SPEC_M[version][6]
    for cr in centers:
        for cc in centers:
            if (cr < 8 and cc < 8) or (cr < 8 and cc > size - 9) or (cr > size - 9 and cc < 8):
                continue
            _draw_alignment(base, is_func, cr, cc)

    # Timing patterns
    for i in range(8, size - 8):
        val = 1 if i % 2 == 0 else 0
        if not is_func[6][i]:
            base[6][i] = val
            is_func[6][i] = True
        if not is_func[i][6]:
            base[i][6] = val
            is_func[i][6] = True

    # Dark module
    base[4 * version + 9][8] = 1
    is_func[4 * version + 9][8] = True

    # Reserve format info & version info areas
    for i in range(9):
        if i != 6:
            is_func[8][i] = True
            is_func[i][8] = True
    for i in range(8):
        is_func[8][size - 1 - i] = True
        is_func[size - 1 - i][8] = True
    if version >= 7:
        for i in range(6):
            for j in range(3):
                is_func[i][size - 11 + j] = True
                is_func[size - 11 + j][i] = True

    # Place data + remainder bits in zig-zag order
    bit_stream: list[int] = []
    for cw in codewords:
        for shift in range(7, -1, -1):
            bit_stream.append((cw >> shift) & 1)
    bit_stream.extend([0] * _REMAINDER_BITS[version])

    bit_idx = 0
    upward = True
    c = size - 1
    while c > 0:
        if c == 6:
            c -= 1
        row_range = range(size - 1, -1, -1) if upward else range(size)
        for r in row_range:
            for dc in (0, -1):
                col = c + dc
                if not is_func[r][col]:
                    base[r][col] = bit_stream[bit_idx] if bit_idx < len(bit_stream) else 0
                    bit_idx += 1
        upward = not upward
        c -= 2

    best_grid: list[list[int]] | None = None
    best_score: int | None = None
    for mask in range(8):
        candidate: list[list[int]] = [
            [
                (base[r][c_i] or 0) ^ (1 if (not is_func[r][c_i] and _mask_condition(mask, r, c_i)) else 0)
                for c_i in range(size)
            ]
            for r in range(size)
        ]
        _apply_format_and_version(candidate, mask, version)
        score = _penalty_score(candidate)
        if best_score is None or score < best_score:
            best_score = score
            best_grid = candidate

    assert best_grid is not None
    return best_grid


def generate_qr_svg(data: str, box_size: int = 8, quiet_modules: int = 4) -> str:
    matrix = generate_qr_matrix(data)
    size = len(matrix)
    total_modules = size + quiet_modules * 2
    px = total_modules * box_size

    path_cmds: list[str] = []
    for r, row in enumerate(matrix):
        for c, val in enumerate(row):
            if val:
                x = (c + quiet_modules) * box_size
                y = (r + quiet_modules) * box_size
                path_cmds.append(f"M{x},{y}h{box_size}v{box_size}h-{box_size}z")

    path_d = "".join(path_cmds)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {px} {px}" '
        f'width="{px}" height="{px}" role="img" aria-label="QR code for mobile demo payment">'
        f'<rect width="100%" height="100%" fill="#ffffff"/>'
        f'<path d="{path_d}" fill="#0B120E"/>'
        f"</svg>"
    )
