from pathlib import Path

from typer.testing import CliRunner

from chessvision.cli import app


def test_square(runner: CliRunner) -> None:
    result = runner.invoke(app, ["square", "tests/assets/square.png"])
    assert result.exit_code == 0
    assert "Black Knight" in result.stdout


def test_square_invalid_image(runner: CliRunner, tmp_path: Path) -> None:
    bad_image = tmp_path / "bad.png"
    bad_image.write_bytes(b"not a valid image")

    result = runner.invoke(app, ["square", str(bad_image)])
    assert result.exit_code == 1
    assert "Failed to open image:" in result.stderr
