"""Read one downloaded image on stdin. Return the exact study card and crop evidence."""
import base64
import io
import json
import sys
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError

Image.MAX_IMAGE_PIXELS = 40_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)


def difference_hash(image):
    pixels = list(image.convert("L").resize((9, 8), Image.Resampling.LANCZOS).getdata())
    bits = "".join("1" if pixels[y * 9 + x] > pixels[y * 9 + x + 1] else "0"
                   for y in range(8) for x in range(8))
    return f"{int(bits, 2):016x}"


def card(data):
    with Image.open(io.BytesIO(data)) as source:
        if getattr(source, "is_animated", False):
            raise ValueError("animated")
        image = ImageOps.exif_transpose(source).convert("RGBA")
        canvas = Image.new("RGB", image.size, "white")
        canvas.paste(image, mask=image.getchannel("A"))
    width, height = canvas.size
    unit = min(width // 4, height // 3)
    if unit < 80:
        raise ValueError("too-small")
    w, h = 4 * unit, 3 * unit
    x, y = (width - w) // 2, (height - h) // 2
    resized = canvas.crop((x, y, x + w, y + h)).resize((320, 240), Image.Resampling.LANCZOS)
    stream = io.BytesIO()
    resized.save(stream, format="WEBP", quality=88, method=4)
    with Image.open(io.BytesIO(stream.getvalue())) as display:
        hashes = [difference_hash(display), difference_hash(ImageOps.mirror(display))]
    return dict(data=base64.b64encode(stream.getvalue()).decode("ascii"), hashes=hashes,
                crop=dict(left=x, top=y, width=w, height=h, originalWidth=width,
                          originalHeight=height, outputWidth=320, outputHeight=240,
                          coordinateSpace="exif-oriented-download"))


try:
    result = card(sys.stdin.buffer.read())
except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError,
        Image.DecompressionBombWarning):
    result = {"invalid": True}
print(json.dumps(result))
