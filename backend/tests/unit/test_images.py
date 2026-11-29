"""The upload pipeline: format check, pixel limit, rotation, resize, WebP, no metadata."""

from io import BytesIO

import pytest
from PIL import Image

from app.errors import BadRequest, DomainError, UnsupportedMediaType
from app.utils.images import MAX_SIDE, ImageFormat, process_image, sniff_format
from tests.images import GPS_INFO, image_bytes, open_webp


@pytest.mark.parametrize(
    ("fmt", "expected"),
    [("JPEG", ImageFormat.JPEG), ("PNG", ImageFormat.PNG), ("WEBP", ImageFormat.WEBP)],
)
def test_sniffs_accepted_formats_from_content(fmt: str, expected: ImageFormat) -> None:
    assert sniff_format(image_bytes(fmt)) is expected


@pytest.mark.parametrize("fmt", ["GIF", "BMP", "TIFF"])
def test_sniff_rejects_other_image_formats(fmt: str) -> None:
    assert sniff_format(image_bytes(fmt)) is None


@pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP"])
def test_every_accepted_format_comes_out_as_webp(fmt: str) -> None:
    result = open_webp(process_image(image_bytes(fmt)))
    assert result.size == (40, 30)


def test_shrinks_the_longest_side_and_keeps_the_ratio() -> None:
    result = open_webp(process_image(image_bytes(size=(4000, 2000))))
    assert result.size == (MAX_SIDE, MAX_SIDE // 2)


def test_does_not_enlarge_small_images() -> None:
    assert open_webp(process_image(image_bytes(size=(300, 200)))).size == (300, 200)


def test_applies_exif_orientation_before_dropping_it() -> None:
    # Orientation 6: the camera was turned, so the picture must be rotated 90 degrees.
    result = open_webp(process_image(image_bytes(size=(200, 100), orientation=6)))
    assert result.size == (100, 200)


def test_strips_exif_including_gps() -> None:
    original = image_bytes(gps=True)
    assert GPS_INFO in Image.open(BytesIO(original)).getexif()

    result = open_webp(process_image(original))

    assert len(result.getexif()) == 0
    assert "exif" not in result.info


def test_keeps_transparency() -> None:
    result = open_webp(process_image(image_bytes("PNG", mode="RGBA")))
    assert result.mode == "RGBA"


def _code(exc: pytest.ExceptionInfo[DomainError]) -> str:
    return exc.value.code


def test_rejects_an_empty_file() -> None:
    with pytest.raises(BadRequest) as exc:
        process_image(b"")
    assert _code(exc) == "EMPTY_FILE"


@pytest.mark.parametrize("data", [b"%PDF-1.7 not an image", image_bytes("GIF")])
def test_rejects_other_types_as_unsupported(data: bytes) -> None:
    with pytest.raises(UnsupportedMediaType) as exc:
        process_image(data)
    assert _code(exc) == "UNSUPPORTED_IMAGE_TYPE"


def test_rejects_a_truncated_file() -> None:
    data = image_bytes(size=(400, 300))
    with pytest.raises(BadRequest) as exc:
        process_image(data[: len(data) // 3])
    assert _code(exc) == "INVALID_IMAGE"


def test_rejects_magic_bytes_followed_by_garbage() -> None:
    with pytest.raises(BadRequest) as exc:
        process_image(b"\x89PNG\r\n\x1a\n" + b"not really a png" * 10)
    assert _code(exc) == "INVALID_IMAGE"


def test_rejects_too_many_pixels_before_decoding() -> None:
    # 8000 x 6000 one-bit pixels compress to a tiny file but declare 48 megapixels.
    with pytest.raises(BadRequest) as exc:
        process_image(image_bytes("PNG", size=(8000, 6000), mode="1"))
    assert _code(exc) == "IMAGE_TOO_LARGE"
