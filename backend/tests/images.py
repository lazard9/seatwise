"""Small images built in memory for upload tests."""

from io import BytesIO

from PIL import Image

# EXIF tag numbers.
ORIENTATION = 0x0112
GPS_INFO = 0x8825


def image_bytes(
    fmt: str = "JPEG",
    size: tuple[int, int] = (40, 30),
    mode: str = "RGB",
    orientation: int | None = None,
    gps: bool = False,
) -> bytes:
    """An image file in `fmt`, optionally with an EXIF orientation and a GPS block."""
    image = Image.new(mode, size, color=0)
    exif = Image.Exif()
    if orientation is not None:
        exif[ORIENTATION] = orientation
    if gps:
        exif[GPS_INFO] = {1: "N", 2: (45.0, 15.0, 0.0)}
    out = BytesIO()
    options = {"exif": exif.tobytes()} if len(exif) else {}
    image.save(out, format=fmt, **options)
    return out.getvalue()


def open_webp(data: bytes) -> Image.Image:
    image = Image.open(BytesIO(data))
    assert image.format == "WEBP"
    return image
