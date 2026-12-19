"""Build a Colab upload ZIP from an explicit, reproducible allowlist."""
import argparse
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

from .data import ROOT, verify_files


def bundle(output):
    inputs = list(verify_files())
    inputs += ["__init__.py", "requirements-colab.txt", "phase3d/data.py", "phase3d/workflow.py",
               "phase3d/numerics.py", "phase3d/snapshot.py"]
    repo = ROOT.parents[1]
    with ZipFile(output, "x", compression=ZIP_DEFLATED) as archive:
        for entry in inputs:
            source = ROOT / entry
            archive.write(source, source.relative_to(repo).as_posix())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    bundle(parser.parse_args().output)
