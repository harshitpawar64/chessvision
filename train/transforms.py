import io
import math
import random
from enum import StrEnum, auto

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont


class Scenario(StrEnum):
    CLEAN = auto()
    JITTER = auto()
    COORDINATES = auto()
    OVERLAYS = auto()
    COMPRESSION = auto()
    MONOCHROME = auto()


_BACKDROPS = ((38, 36, 33, 255), (245, 245, 245, 255))
_HIGHLIGHT_COLORS = (
    (255, 255, 51, 128),  # Chess.com last move
    (155, 199, 0, 105),  # Lichess last move
    (235, 97, 80, 204),  # Chess.com right-click red
    (255, 170, 0, 204),  # Chess.com right-click orange
    (82, 176, 220, 204),  # Chess.com right-click blue
    (172, 206, 89, 204),  # Chess.com right-click green
    (244, 42, 50, 128),  # Chess.com premove red
)
_CIRCLE_COLORS = (
    (21, 120, 27, 190),  # Lichess green
    (136, 32, 32, 190),  # Lichess red
    (0, 48, 136, 190),  # Lichess blue
    (230, 143, 0, 190),  # Lichess orange
)
_ARROW_COLORS = (
    (172, 206, 89, 200),  # Chess.com green
    (82, 176, 220, 200),  # Chess.com blue
    (255, 170, 0, 200),  # Chess.com orange
    (235, 97, 80, 200),  # Chess.com red
    (21, 120, 27, 190),  # Lichess green
    (136, 32, 32, 190),  # Lichess red
    (0, 48, 136, 190),  # Lichess blue
    (230, 143, 0, 190),  # Lichess orange
    (0, 48, 136, 95),  # Lichess engine blue-gray
    (74, 74, 74, 95),  # Lichess engine gray
)
_RESAMPLERS = (
    Image.Resampling.NEAREST,
    Image.Resampling.BILINEAR,
    Image.Resampling.BICUBIC,
)


def _composite_backdrop(background: Image.Image, rng: random.Random) -> Image.Image:
    return Image.alpha_composite(
        Image.new("RGBA", background.size, rng.choice(_BACKDROPS)), background
    )


def _sample_overlay_effects(label: str, rng: random.Random) -> list[str]:
    overlay_pool = ["highlight", "hint", "arrow", "circle"]
    if label in ("wK", "bK"):
        overlay_pool.append("check")
    return rng.sample(overlay_pool, k=rng.randint(1, 2))


def _composite_piece(
    canvas: Image.Image, piece: Image.Image, max_shift: int, rng: random.Random
) -> Image.Image:
    piece_layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    x = (canvas.width - piece.width) // 2 + rng.randint(-max_shift, max_shift)
    y = (canvas.height - piece.height) // 2 + rng.randint(-max_shift, max_shift)
    piece_layer.paste(piece, (x, y))
    return Image.alpha_composite(canvas, piece_layer)


def _apply_under_overlays(
    canvas: Image.Image, effects: list[str], has_piece: bool, rng: random.Random
) -> Image.Image:
    width, height = canvas.size
    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay, "RGBA")
    applied = False

    if "highlight" in effects:
        draw.rectangle((0, 0, width, height), fill=rng.choice(_HIGHLIGHT_COLORS))
        applied = True

    if "check" in effects:
        glow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
        glow_draw = ImageDraw.Draw(glow)
        padding = rng.randint(10, 20)
        glow_draw.ellipse(
            (padding, padding, width - padding, height - padding),
            fill=(220, 30, 30, 210),
        )
        glow = glow.filter(ImageFilter.GaussianBlur(radius=12))
        overlay = Image.alpha_composite(overlay, glow)
        draw = ImageDraw.Draw(overlay, "RGBA")
        applied = True

    if "hint" in effects and has_piece:
        draw.ellipse(
            (6, 6, width - 6, height - 6),
            outline=(0, 0, 0, 75),
            width=rng.randint(6, 10),
        )
        applied = True

    return Image.alpha_composite(canvas, overlay) if applied else canvas


def _draw_arrow(width: int, height: int, rng: random.Random) -> Image.Image:
    arrow_layer = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(arrow_layer)
    color = rng.choice(_ARROW_COLORS)
    is_engine_arrow = color[3] < 120
    shaft_width = rng.randint(22, 28) if is_engine_arrow else rng.randint(14, 22)
    angle = math.radians(rng.choice((0, 45, 90, 135, 180, 225, 270, 315)))
    dx, dy = math.cos(angle), math.sin(angle)
    perp_x, perp_y = -dy, dx
    center_x, center_y = width / 2, height / 2
    span = max(width, height)
    part = rng.choice(("head", "tail", "shaft"))

    if part == "head":
        head_length = shaft_width * 2.1
        head_half_width = shaft_width * 1.45
        tip_x = center_x + dx * (head_length * 0.45)
        tip_y = center_y + dy * (head_length * 0.45)
        base_x = tip_x - dx * head_length
        base_y = tip_y - dy * head_length
        draw.line(
            ((center_x - dx * span, center_y - dy * span), (base_x, base_y)),
            fill=color,
            width=shaft_width,
        )
        draw.polygon(
            (
                (tip_x, tip_y),
                (base_x + perp_x * head_half_width, base_y + perp_y * head_half_width),
                (base_x - perp_x * head_half_width, base_y - perp_y * head_half_width),
            ),
            fill=color,
        )
    elif part == "tail":
        radius = shaft_width / 2
        draw.ellipse(
            (
                center_x - radius,
                center_y - radius,
                center_x + radius,
                center_y + radius,
            ),
            fill=color,
        )
        draw.line(
            ((center_x, center_y), (center_x + dx * span, center_y + dy * span)),
            fill=color,
            width=shaft_width,
        )
    else:
        draw.line(
            (
                (center_x - dx * span, center_y - dy * span),
                (center_x + dx * span, center_y + dy * span),
            ),
            fill=color,
            width=shaft_width,
        )

    return arrow_layer


def _apply_over_overlays(
    canvas: Image.Image, effects: list[str], has_piece: bool, rng: random.Random
) -> Image.Image:
    active_effects = [
        effect
        for effect in effects
        if effect in ("arrow", "circle") or (effect == "hint" and not has_piece)
    ]
    if not active_effects:
        return canvas

    width, height = canvas.size
    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay, "RGBA")

    for effect in active_effects:
        if effect == "hint":
            radius = rng.randint(14, 22)
            center_x, center_y = width // 2, height // 2
            draw.ellipse(
                (
                    center_x - radius,
                    center_y - radius,
                    center_x + radius,
                    center_y + radius,
                ),
                fill=(0, 0, 0, 65),
            )
        elif effect == "circle":
            draw.ellipse(
                (3, 3, width - 3, height - 3),
                outline=rng.choice(_CIRCLE_COLORS),
                width=rng.randint(6, 9),
            )
        else:
            overlay = Image.alpha_composite(overlay, _draw_arrow(width, height, rng))
            draw = ImageDraw.Draw(overlay, "RGBA")

    return Image.alpha_composite(canvas, overlay)


def _apply_jitter(
    image: Image.Image, neighbor_background: Image.Image, rng: random.Random
) -> Image.Image:
    width, height = image.size
    neighbor = _composite_backdrop(neighbor_background, rng)
    output = image.copy()

    for edge in rng.sample(("top", "bottom", "left", "right"), k=rng.randint(1, 2)):
        strip_width = rng.randint(4, 12)
        if edge == "top":
            output.paste(
                neighbor.crop((0, height - strip_width, width, height)), (0, 0)
            )
        elif edge == "bottom":
            output.paste(
                neighbor.crop((0, 0, width, strip_width)), (0, height - strip_width)
            )
        elif edge == "left":
            output.paste(neighbor.crop((width - strip_width, 0, width, height)), (0, 0))
        else:
            output.paste(
                neighbor.crop((0, 0, strip_width, height)), (width - strip_width, 0)
            )
    return output


def _apply_coordinates(image: Image.Image, rng: random.Random) -> Image.Image:
    output = image.copy()
    draw = ImageDraw.Draw(output, "RGBA")
    mean_luminance = float(np.asarray(output.convert("L")).mean())
    ink_color = (240, 240, 240, 230) if mean_luminance < 128 else (45, 45, 45, 230)
    font = ImageFont.load_default(size=rng.randint(16, 26))
    width, height = output.size

    corner = rng.choice(("top_left", "top_right", "bottom_left", "bottom_right"))
    text = (
        rng.choice("12345678") if corner.startswith("top") else rng.choice("abcdefgh")
    )
    bbox = draw.textbbox((0, 0), text, font=font)
    x = 4 if corner.endswith("left") else width - bbox[2] - 5
    y = 2 if corner.startswith("top") else height - bbox[3] - 4
    draw.text((x, y), text, fill=ink_color, font=font)
    return output


def _apply_compression(image: Image.Image, rng: random.Random) -> Image.Image:
    rgb_image = image.convert("RGB")
    target_size = rng.randint(24, 44)
    rgb_image = rgb_image.resize((target_size, target_size), rng.choice(_RESAMPLERS))
    if rng.random() < 0.5:
        rgb_image = rgb_image.filter(
            ImageFilter.GaussianBlur(radius=rng.uniform(0.4, 1.0))
        )

    buffer = io.BytesIO()
    rgb_image.save(buffer, format="JPEG", quality=rng.randint(20, 55))
    buffer.seek(0)
    with Image.open(buffer) as decoded:
        return decoded.convert("RGB")


def _apply_monochrome(
    image: Image.Image, is_empty: bool, rng: random.Random
) -> Image.Image:
    grayscale = image.convert("L")
    if is_empty and rng.random() < 0.35:
        draw = ImageDraw.Draw(grayscale)
        step = rng.randint(8, 14)
        width, height = grayscale.size
        for offset in range(-height, width, step):
            draw.line(
                ((offset, 0), (offset + height, height)),
                fill=rng.randint(60, 140),
                width=1,
            )

    rgb_image = grayscale.convert("RGB")
    if rng.random() < 0.5:
        pixels = np.asarray(rgb_image, dtype=np.float32)
        pixels[..., 0] = np.clip(pixels[..., 0] * 1.06, 0, 255)
        pixels[..., 2] = np.clip(pixels[..., 2] * 0.88, 0, 255)
        rgb_image = Image.fromarray(pixels.astype(np.uint8))

    rgb_image = ImageEnhance.Contrast(rgb_image).enhance(rng.uniform(0.5, 0.9))
    rgb_image = ImageEnhance.Brightness(rgb_image).enhance(rng.uniform(0.75, 1.25))

    if rng.random() < 0.5:
        angle = rng.uniform(-5.0, 5.0)
        mean_rgb = tuple(
            int(channel) for channel in np.asarray(rgb_image).mean(axis=(0, 1))
        )
        rgb_image = rgb_image.rotate(
            angle, resample=Image.Resampling.BICUBIC, fillcolor=mean_rgb
        )

    return rgb_image


def generate_sample(
    scenario: Scenario,
    label: str,
    backgrounds: list[Image.Image],
    pieces: dict[str, list[Image.Image]],
    rng: random.Random,
) -> Image.Image:
    background = rng.choice(backgrounds)
    piece = None if label == "empty" else rng.choice(pieces[label])
    canvas = _composite_backdrop(background, rng)

    overlay_effects = (
        _sample_overlay_effects(label, rng) if scenario is Scenario.OVERLAYS else []
    )
    if overlay_effects:
        canvas = _apply_under_overlays(
            canvas, overlay_effects, has_piece=piece is not None, rng=rng
        )

    if piece is not None:
        max_shift = 16 if scenario is Scenario.JITTER else 8
        canvas = _composite_piece(canvas, piece, max_shift=max_shift, rng=rng)

    if overlay_effects:
        canvas = _apply_over_overlays(
            canvas, overlay_effects, has_piece=piece is not None, rng=rng
        )
    elif scenario is Scenario.JITTER:
        canvas = _apply_jitter(canvas, rng.choice(backgrounds), rng)
    elif scenario is Scenario.COORDINATES:
        canvas = _apply_coordinates(canvas, rng)
    elif scenario is Scenario.COMPRESSION:
        return _apply_compression(canvas, rng)
    elif scenario is Scenario.MONOCHROME:
        return _apply_monochrome(canvas, is_empty=piece is None, rng=rng)

    return canvas.convert("RGB")


def generate_training_sample(
    label: str,
    backgrounds: list[Image.Image],
    pieces: dict[str, list[Image.Image]],
    rng: random.Random,
) -> Image.Image:
    background = rng.choice(backgrounds)
    piece = None if label == "empty" else rng.choice(pieces[label])
    canvas = _composite_backdrop(background, rng)

    overlay_effects = _sample_overlay_effects(label, rng) if rng.random() < 0.30 else []
    use_jitter = rng.random() < 0.20

    if overlay_effects:
        canvas = _apply_under_overlays(
            canvas, overlay_effects, has_piece=piece is not None, rng=rng
        )

    if piece is not None:
        max_shift = 14 if use_jitter else 8
        canvas = _composite_piece(canvas, piece, max_shift=max_shift, rng=rng)

    if overlay_effects:
        canvas = _apply_over_overlays(
            canvas, overlay_effects, has_piece=piece is not None, rng=rng
        )
    if use_jitter:
        canvas = _apply_jitter(canvas, rng.choice(backgrounds), rng)
    if rng.random() < 0.20:
        canvas = _apply_coordinates(canvas, rng)

    image = canvas.convert("RGB")
    if rng.random() < 0.15:
        image = _apply_monochrome(image, is_empty=piece is None, rng=rng)
    if rng.random() < 0.20:
        image = _apply_compression(image, rng)

    return image
