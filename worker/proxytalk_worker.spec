# -*- mode: python ; coding: utf-8 -*-

from pathlib import Path
from PyInstaller.utils.hooks import collect_submodules, copy_metadata


worker_root = Path(SPECPATH)
repository_root = worker_root.parent


def include_mcp(name):
    return name != "mcp.cli" and not name.startswith("mcp.cli.")


analysis = Analysis(
    [str(worker_root / "main.py")],
    pathex=[str(repository_root)],
    binaries=[],
    datas=[*copy_metadata("mcp"), *copy_metadata("silk-python")],
    hiddenimports=[
        "worker.proxytalk.errors",
        "worker.proxytalk.exporter",
        "worker.proxytalk.mcp_adapter",
        "worker.proxytalk.models",
        "worker.proxytalk.protocol",
        "worker.proxytalk.providers",
        "worker.proxytalk.runtime",
        "worker.proxytalk.skills",
        "worker.proxytalk.store",
        "worker.proxytalk.vault",
        "worker.proxytalk.wechat_content",
        "worker.proxytalk.wechat_crypto",
        "worker.proxytalk.wechat_image",
        "worker.proxytalk.wechat_source",
        "pysilk",
        *collect_submodules("mcp", filter=include_mcp),
    ],
    noarchive=False,
)
pyz = PYZ(analysis.pure)
exe = EXE(
    pyz,
    analysis.scripts,
    analysis.binaries,
    analysis.datas,
    [],
    name="proxytalk-worker",
    console=True,
    disable_windowed_traceback=True,
)
