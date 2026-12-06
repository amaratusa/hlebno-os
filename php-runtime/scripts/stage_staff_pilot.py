#!/usr/bin/env python3
"""Build a separate, disabled-by-default staff pilot from allowlisted files."""
from pathlib import Path
import shutil
import sys

if len(sys.argv) != 2:
    raise SystemExit("usage: stage_staff_pilot.py NEW_SEPARATE_BUNDLE_DIR")
source = Path(__file__).resolve().parent.parent
bundle = Path(sys.argv[1]).absolute()
bundle.mkdir(exist_ok=False, parents=False)
public = bundle / "public"
private_src = bundle / "src"
public.mkdir()
private_src.mkdir()
shutil.copyfile(source / "staff-public/index.php", public / "index.php")
for name in ("StaffHttp.php", "StaffAuth.php", "StaffOrders.php", "StaffOrderStatus.php", "StaffInboxView.php", "OutletSetup.php"):
    shutil.copyfile(source / "src" / name, private_src / name)
assert {x.name for x in public.iterdir()} == {"index.php"}
print(f"Staff browser pilot only: {public}; synthetic gate remains enabled")
