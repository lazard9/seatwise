"""Turn an uploaded file into a safe, small WebP.

The file's name and declared type are ignored: the format comes from its first bytes,
and Pillow must agree after decoding it.
"""

from enum import StrEnum
from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError

from app.errors import BadRequest, UnsupportedMediaType

MAX_SIDE = 1600
# A small file can declare a huge canvas that takes gigabytes to decode. 40 million
# pixels is a little more than a 7000 x 5700 photo.
MAX_PIXELS = 40_000_000
WEBP_QUALITY = 82


class ImageFormat(StrEnum):
    JPEG = "JPEG"
    PNG = "PNG"
    WEBP = "WEBP"


def sniff_format(data: bytes) -> ImageFormat | None:
    """The format from the file's magic bytes, or None when it is not one we accept."""
    if data.startswith(b"\xff\xd8\xff"):
        return ImageFormat.JPEG
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ImageFormat.PNG
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ImageFormat.WEBP
    return None


def _invalid() -> BadRequest:
    return BadRequest("The file could not be read as an image", code="INVALID_IMAGE")


def process_image(data: bytes) -> bytes:
    """Check, decode, rotate, shrink and re-encode an image. Returns WebP bytes.

    Re-encoding drops every metadata block, so EXIF data such as GPS location is gone.
    CPU-bound: call it from a worker thread.
    """
    if not data:
        raise BadRequest("The file is empty", code="EMPTY_FILE")
    sniffed = sniff_format(data)
    if sniffed is None:
        raise UnsupportedMediaType(
            "Only JPEG, PNG and WebP images are accepted", code="UNSUPPORTED_IMAGE_TYPE"
        )

    try:
        # open() reads only the header, so the pixel count is known before decoding.
        with Image.open(BytesIO(data)) as image:
            if image.format != sniffed.value:
                raise _invalid()
            width, height = image.size
            if width * height > MAX_PIXELS:
                raise BadRequest(
                    "The image has too many pixels; the limit is 40 megapixels",
                    code="IMAGE_TOO_LARGE",
                )
            image.load()
            result = _prepare(image)
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        # Pillow reports truncated or corrupt files with these.
        raise _invalid() from exc
    except Image.DecompressionBombError as exc:
        raise BadRequest("The image has too many pixels", code="IMAGE_TOO_LARGE") from exc

    out = BytesIO()
    result.save(out, format="WEBP", quality=WEBP_QUALITY, method=4)
    return out.getvalue()


def _prepare(image: Image.Image) -> Image.Image:
    # Phones store photos sideways and record the turn in EXIF. Apply it, since the
    # EXIF block is dropped below.
    upright = ImageOps.exif_transpose(image)
    has_alpha = upright.mode in {"RGBA", "LA", "PA"} or (
        upright.mode == "P" and "transparency" in upright.info
    )
    converted = upright.convert("RGBA" if has_alpha else "RGB")
    converted.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
    return converted
